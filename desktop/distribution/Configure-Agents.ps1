#requires -Version 7.0
<#
.SYNOPSIS
Configure Lodestar skills for a selected Windows agent host and optionally WSL.
.DESCRIPTION
Run from the installed or configured portable distribution. Plan is the default;
-Apply installs or upgrades owned skill payloads and the selected launcher.
-Wsl discovers the default WSL distro's current user's home, or specify
-Distribution. It does not change shell profiles, install WSL or enable hooks.
Use the separate native adapter guide for Codex plugin registration and hook trust.
#>
[CmdletBinding()]
param(
    [ValidateSet('codex','claude','opencode','hermes','all')][string]$Target = 'codex',
    [string]$Skills = 'lodestar',
    [string]$WindowsHome,
    [switch]$Apply,
    [switch]$Wsl,
    [string]$Distribution,
    [string]$NativeAdapterRoot,
    [string]$CodexCommand = 'codex',
    [switch]$ReplaceLocal
)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
function Get-NativeFileInventory([string]$Root) {
    $files=[Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    $pending=[Collections.Generic.Stack[string]]::new()
    $rootPath=[IO.Path]::GetFullPath($Root)
    if(-not [IO.Directory]::Exists($rootPath)){return $null}
    $pending.Push($rootPath)
    while($pending.Count){
        $directory=$pending.Pop()
        if(([IO.File]::GetAttributes($directory) -band [IO.FileAttributes]::ReparsePoint)){return $null}
        foreach($item in Get-ChildItem -LiteralPath $directory -Force){
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){return $null}
            if($item.PSIsContainer){$pending.Push($item.FullName)}
            else{$files.Add([IO.Path]::GetRelativePath($rootPath,$item.FullName),(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash)}
        }
    }
    return ,$files
}
function Test-ExactNativePlugin($Entry,[string]$Selector,[string]$Version,[string]$SourceRoot,[string]$HomePath) {
    if(-not $Entry -or $Entry.pluginId -cne $Selector -or $Entry.version -cne $Version -or -not $Entry.enabled -or -not $Entry.installed -or
       $Entry.source.source -cne 'local' -or [IO.Path]::GetFullPath($Entry.source.path) -ine $SourceRoot){return $false}
    if($Entry.marketplaceName -notmatch '\A[A-Za-z0-9_-]+\z' -or $Version -notmatch '\A[0-9]+\.[0-9]+\.[0-9]+\z'){return $false}
    $cache=Join-Path $HomePath ("plugins/cache/"+$Entry.marketplaceName+"/lodestar/"+$Version)
    try{
        $sourceFiles=Get-NativeFileInventory $SourceRoot
        $cachedFiles=Get-NativeFileInventory $cache
        if($null -eq $sourceFiles -or $null -eq $cachedFiles -or $sourceFiles.Count -eq 0 -or $sourceFiles.Count -ne $cachedFiles.Count){return $false}
        foreach($relative in $sourceFiles.Keys){
            if(-not $cachedFiles.ContainsKey($relative) -or $cachedFiles[$relative] -cne $sourceFiles[$relative]){return $false}
        }
        return $true
    }catch{return $false}
}
function Get-CodexPluginInventory {
    $value=(& $codex.Source plugin list --json | Out-String | ConvertFrom-Json)
    if ($LASTEXITCODE -ne 0) { throw 'Codex plugin inventory is unavailable.' }
    return $value
}
try {
    $cli=Join-Path $PSScriptRoot 'Lodestar.cmd'
    if (-not [IO.File]::Exists($cli)) { throw 'Use the installed or configured Lodestar distribution.' }
    $description=(& $cli -DescribeOnly | Out-String | ConvertFrom-Json)
    if($LASTEXITCODE -ne 0 -or $description.arguments[1] -ne '--db'){throw 'The configured core launcher did not report its selected database.'}
    $common=@('setup','--target',$Target,'--skills',$Skills,'--launcher-db',$description.arguments[2])
    $localHome=if($WindowsHome){(Resolve-Path -LiteralPath $WindowsHome).Path}else{$HOME}
    $windowsOptions=@(); if($WindowsHome){$windowsOptions+=@('--home',$localHome)}
    if ($Apply) { $common+= '--apply' }
    if ($ReplaceLocal) { $common+= '--replace-local' }
    $linuxHome=$null; $wslHome=$null; $wslArgs=@()
    if ($Wsl -or $Distribution) {
        $wslExe=Get-Command wsl.exe -ErrorAction Stop
        if ($Distribution) { $wslArgs+=@('-d',$Distribution) }
        $wslArgs+=@('--exec')
        $linuxHome=(& $wslExe.Source @wslArgs sh -lc 'printf "%s\n" "$HOME"')
        if ($LASTEXITCODE -ne 0 -or @($linuxHome).Count -ne 1 -or $linuxHome -notmatch '^/') {
            throw 'Cannot resolve the selected WSL user home. Install/start that distro and configure its default user first.'
        }
        $wslHome=(& $wslExe.Source @wslArgs sh -lc 'wslpath -w "$HOME"')
        if ($LASTEXITCODE -ne 0 -or @($wslHome).Count -ne 1 -or $wslHome -notmatch '^\\\\wsl(?:\.localhost|\$)\\' -or -not (Test-Path -LiteralPath $wslHome -PathType Container)) {
            throw 'Cannot resolve the selected distro home from Windows. No agent setup was attempted.'
        }
        Write-Host "Selected WSL home: $wslHome"
    }
    $nativeSelector='lodestar@lodestar-native'
    if ($NativeAdapterRoot) {
        if ($Target -notin @('codex','all')) { throw '-NativeAdapterRoot requires Codex in the selected target.' }
        $NativeAdapterRoot=(Resolve-Path -LiteralPath $NativeAdapterRoot).Path
        $plugin=Get-Content -LiteralPath (Join-Path $NativeAdapterRoot '.codex-plugin/plugin.json') -Raw | ConvertFrom-Json
        $market=Get-Content -LiteralPath (Join-Path $NativeAdapterRoot '.agents/plugins/marketplace.json') -Raw | ConvertFrom-Json
        if ($plugin.name -ne 'lodestar' -or $market.name -ne 'lodestar-native') { throw 'Select the extracted, checksum-verified native Lodestar adapter root, not the generic core.' }
        $codex=Get-Command $CodexCommand -ErrorAction Stop
        $installed=Get-CodexPluginInventory
        $existing=@($installed.installed | Where-Object { $_.name -eq 'lodestar' })
        if ($existing.Count -gt 1 -or ($existing.Count -eq 1 -and ($existing[0].source.source -ne 'local' -or [IO.Path]::GetFullPath($existing[0].source.path) -ine $NativeAdapterRoot))) {
            throw 'An existing Lodestar plugin uses a different source. Update its own marketplace to the verified adapter root first; this command will not install a duplicate.'
        }
        if($existing.Count -eq 1){$nativeSelector=$existing[0].pluginId}
        $codexHome=if($env:CODEX_HOME){$env:CODEX_HOME}else{Join-Path $localHome '.codex'}
        $bindingPath=Join-Path $codexHome ('plugins/data/'+($nativeSelector.Replace('@','-'))+'/runtime-binding.json')
        $entry=$description.arguments[0]
        $core=Get-Content -LiteralPath (Join-Path (Split-Path -Parent $entry) 'package.json') -Raw | ConvertFrom-Json
        $binding=[ordered]@{schema=1;node=$description.executable;entry=$entry;version=$core.version;entry_sha256=(Get-FileHash -LiteralPath $entry -Algorithm SHA256).Hash.ToLowerInvariant();database=$description.arguments[2]}
        $priorBytes=$null
        if (Test-Path -LiteralPath $bindingPath) {
            $priorBytes=[IO.File]::ReadAllBytes($bindingPath)
            $prior=[Text.Encoding]::UTF8.GetString($priorBytes)|ConvertFrom-Json
            if($prior.schema -ne 1 -or -not $prior.node -or -not $prior.entry -or -not $prior.version -or $prior.entry_sha256 -notmatch '^[0-9a-f]{64}$'){
                throw 'The existing native runtime binding is invalid; preserve it and inspect before upgrading.'
            }
            if($prior.PSObject.Properties.Name -contains 'database' -and $prior.database -ine $binding.database){
                throw 'The existing native binding selects a different database. Select the same database in the installer or intentionally reconcile the existing binding first.'
            }
        }
        Write-Host "Native plugin plan: $nativeSelector, adapter $($plugin.version), core $($core.version), marketplace $NativeAdapterRoot, binding $bindingPath, database $($binding.database)"
    }
    $posixShim=Join-Path $localHome '.local/bin/lodestar'
    & $cli @common @windowsOptions --posix-shim $posixShim
    if ($LASTEXITCODE -ne 0) { throw 'Windows skills setup failed; review the exact result before retrying.' }
    if ($Apply) {
        $verification = (& $cli skills verify --target $Target --skills $Skills @windowsOptions | Out-String | ConvertFrom-Json)
        if ($LASTEXITCODE -ne 0 -or -not $verification.ok -or -not $verification.data.verified) { throw 'Windows skill verification failed.' }
        Write-Host 'Windows skills verified.'
    }
    if ($wslHome) {
        $shim=Join-Path $wslHome '.local/bin/lodestar'
        & $cli @common --home $wslHome --wsl-shim $shim
        if ($LASTEXITCODE -ne 0) { throw 'WSL setup failed; review the reported launcher or skill conflict.' }
        if ($Apply) {
            $verification = (& $cli skills verify --target $Target --skills $Skills --home $wslHome | Out-String | ConvertFrom-Json)
            if ($LASTEXITCODE -ne 0 -or -not $verification.ok -or -not $verification.data.verified) { throw 'WSL skill verification failed.' }
            Write-Host 'WSL skills verified.'
            $windowsDoctor=(& $cli doctor --quick | Out-String | ConvertFrom-Json)
            $linuxDoctor=(& $wslExe.Source @wslArgs "$linuxHome/.local/bin/lodestar" doctor --quick | Out-String | ConvertFrom-Json)
            if ($LASTEXITCODE -ne 0 -or -not $linuxDoctor.ok -or -not $windowsDoctor.ok -or -not $linuxDoctor.data.quick_check_passed -or -not $windowsDoctor.data.quick_check_passed -or -not $windowsDoctor.database_instance_id -or $linuxDoctor.database_instance_id -ne $windowsDoctor.database_instance_id -or $linuxDoctor.database_epoch -ne $windowsDoctor.database_epoch) {
                throw 'WSL did not open the selected Windows database. Check launcher, database, and WSL interoperability.'
            }
            & $wslExe.Source @wslArgs "$linuxHome/.local/bin/lodestar" --version
            Write-Host 'WSL and Windows selected the same database instance and recovery epoch.'
        }
        Write-Host 'The WSL and Git Bash launchers default to the selected Windows database. An explicit --db can select another store. Ensure ~/.local/bin is on PATH in the selected Linux shell.'
    }
    if ($NativeAdapterRoot -and $Apply) {
        if (-not $existing.Count) {
            & $codex.Source plugin marketplace add $NativeAdapterRoot
            if ($LASTEXITCODE -ne 0) { throw 'Adding the verified local native marketplace failed.' }
        }
        $latest=@((Get-CodexPluginInventory).installed | Where-Object { $_.name -eq 'lodestar' })
        if($latest.Count -gt 1 -or ($latest.Count -eq 1 -and ($latest[0].pluginId -cne $nativeSelector -or $latest[0].source.source -cne 'local' -or [IO.Path]::GetFullPath($latest[0].source.path) -ine $NativeAdapterRoot))){
            throw 'The selected Lodestar plugin changed during setup; inspect it before retrying.'
        }
        if($latest.Count -eq 1 -and (Test-ExactNativePlugin $latest[0] $nativeSelector $plugin.version $NativeAdapterRoot $codexHome)){
            Write-Host "Native plugin $nativeSelector already matches the verified adapter version and bytes; retaining its installed cache."
        }else{
            & $codex.Source plugin add $nativeSelector --json
            if ($LASTEXITCODE -ne 0) { throw 'Codex native plugin installation failed.' }
        }
        $observed=@((Get-CodexPluginInventory).installed | Where-Object { $_.name -eq 'lodestar' })
        if($observed.Count -ne 1 -or -not (Test-ExactNativePlugin $observed[0] $nativeSelector $plugin.version $NativeAdapterRoot $codexHome)){
            throw 'Native plugin was not observed enabled at the requested source, version and cached bytes.'
        }
        [IO.Directory]::CreateDirectory((Split-Path -Parent $bindingPath)) | Out-Null
        $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($binding|ConvertTo-Json -Depth 4))
        if ($null -eq $priorBytes) {
            $stream=[IO.File]::Open($bindingPath,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
            try{$stream.Write($bytes);$stream.Flush($true)}finally{$stream.Dispose()}
        } elseif (-not [Linq.Enumerable]::SequenceEqual([byte[]]$priorBytes,[byte[]]$bytes)) {
            if (-not [Linq.Enumerable]::SequenceEqual([byte[]]$priorBytes,[IO.File]::ReadAllBytes($bindingPath))) {
                throw 'The native runtime binding changed during setup. Inspect it before retrying.'
            }
            $stage="$bindingPath.$([guid]::NewGuid()).stage"
            [IO.File]::WriteAllBytes($stage,$bytes)
            [IO.File]::Replace($stage,$bindingPath,"$bindingPath.$([guid]::NewGuid()).previous")
        }
        if(-not [Linq.Enumerable]::SequenceEqual([byte[]]$bytes,[IO.File]::ReadAllBytes($bindingPath))){
            throw 'The written native runtime binding could not be confirmed. Inspect it before retrying.'
        }
        Write-Host "Verified installed native plugin $nativeSelector $($plugin.version). Restart Codex and check the actual MCP runtime; hook trust still needs user review."
    }
    Write-Host 'Agent skill setup does not itself enable plugins or hook trust. Use -NativeAdapterRoot to add or update the separately verified native adapter with the same marketplace identity. For Codex Desktop/CLI, install ONE verified Lodestar plugin, enable/approve its hooks in Codex, restart the host, and check lodestar_runtime_status or lodestar_describe. See core/docs/installation.md.'
    if (-not $Apply) { Write-Host 'Plan only: rerun this command with -Apply to install the selected integrations.' }
    exit 0
} catch {
    [Console]::Error.WriteLine("Configure-Agents: $($_.Exception.Message)")
    exit 1
}