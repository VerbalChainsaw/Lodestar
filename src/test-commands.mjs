// Which shell commands are test runs. Shared by the core and the host hooks,
// so a hook can ignore everything else without starting Lodestar.
//
// Only options known to leave the meaning of the exit code alone are accepted. Any other
// one may skip the tests, only list them, ignore their failure or run them somewhere else.
// Missing a run costs one more run. Noting a run that never happened costs trust.
const words = (text) => new Set(text.split(" "));
const JS = "--run --ci --coverage --no-coverage --silent --quiet --verbose --color --no-color --colors --bail -b --runInBand -i --maxWorkers --reporter --reporters -R -t --testNamePattern "
  + "--testPathPattern --testPathPatterns -g --grep --fgrep --forceExit --detectOpenHandles --project --workers --retries --timeout --testTimeout --pool --parallel --no-file-parallelism --exit "
  + "--recursive --require -r --config -c --max-failures -x --headed --browser --spec --headless --shard --logHeapUsage --serial --match -m --tap --environment --globals";
const NODE = "--test-reporter=spec --test-reporter=tap --test-concurrency --test-timeout --test-force-exit --test-isolation --experimental-strip-types --experimental-test-coverage "
  + "--experimental-test-module-mocks --experimental-sqlite --import --require -r --loader --enable-source-maps --no-warnings --conditions -C --max-old-space-size --expose-gc";
const PY = "-v -vv -vvv -q -qq -s -x -k -m -n -l -f -b -c -p -t -W -ra -rA -rs -rf -rx -rP --verbose --quiet --tb --maxfail --cov --cov-report --cov-branch --cov-config --cov-append --no-cov --cov-fail-under --durations "
  + "--color --disable-warnings --strict-markers --strict-config --strict --exitfirst --lf --last-failed --ff --failed-first --timeout --no-header --no-summary --showlocals --capture --dist --import-mode --numprocesses "
  + "--junitxml --junit-xml --pyargs --log-cli-level --log-level --failfast --buffer --locals --reruns --runslow --run-slow --randomly-seed --asyncio-mode";
const GO = "-v -race -cover -covermode -coverprofile -coverpkg -count -run -short -timeout -failfast -parallel -tags -shuffle -json -p -mod -vet";
const CARGO = "--release -r --workspace --all --all-features --no-default-features --features -F -p --package --lib --bins --bin --tests --test --doc --all-targets --no-fail-fast -q --quiet -v -vv --verbose -j --jobs "
  + "--locked --offline --frozen --profile --exclude --nocapture --test-threads --ignored --include-ignored --exact --show-output --skip --color --cargo-profile --run-ignored --status-level";
const DOTNET = "-c --configuration --no-build --no-restore --nologo -v --verbosity --filter --logger -l --framework -f --collect --settings -s --blame --results-directory -r --runtime -m";
const OTHER = "--trace --seed --cover --only --exclude --include --max-failures --parallel --filter -c --configuration --enable-code-coverage -v --verbose --coverage --plain-name -n --tags -t --concurrency -j "
  + "--reporter -r --platform -p -A --allow-all --allow-read --allow-write --allow-net --allow-env --allow-run --allow-sys --allow-ffi --fail-fast --quiet -q --no-check --name --exclude-tags";
const RUBY = "--filter --testsuite --group --exclude-group --colors --testdox --stop-on-failure --coverage-text --no-coverage -c --configuration -f --format --fail-fast --tag -t -e --example --order --seed --color --colour "
  + "--profile --backtrace -b -I --require -r";
const PM = "--silent -s --loglevel --reporter -w --workspace --workspaces -r --recursive --filter -F --stream --parallel --foreground-scripts --if-any";
const MVN = "-q -B -U -o -e -T -am -amd -pl -ntp --quiet --batch-mode --update-snapshots --offline --errors --threads --also-make --projects --no-transfer-progress --fail-fast -ff";
const GRADLE = "--info --stacktrace --no-daemon --daemon --parallel --rerun-tasks --console --continue --tests --quiet -q -i -s --offline --build-cache --no-build-cache --warning-mode --max-workers --configuration-cache";
const MAKE = "-j -s -k --silent --quiet --keep-going --jobs --no-print-directory -B --always-make --output-sync -O";
const CTEST = "-V -VV --output-on-failure -j --parallel -R -E -L -LE -C --build-config --timeout --verbose -Q --quiet --stop-on-failure --test-dir";
// Settings that change how a run looks, not what it runs. Any other one can replace the run itself.
const HARMLESS = /^(?:CI|NODE_ENV|RAILS_ENV|RACK_ENV|APP_ENV|MIX_ENV|FORCE_COLOR|NO_COLOR|CLICOLOR(?:_FORCE)?|TZ|LANG|LC_[A-Z]+|TERM|COLUMNS|DEBUG|PYTHONUNBUFFERED|PYTHONDONTWRITEBYTECODE|PYTHONHASHSEED|RUST_BACKTRACE|RUST_LOG|CGO_ENABLED)=/u;

// Verbs in a script's name that say it does something other than test, such as test:db:reset.
const CHORE = /^(?:servers?|start|stop|watch|debug|set|setup|tear|teardown|up|down|install|build|clean|cleanup|update|upgrade|lint|types?|typecheck|data|gen|generate|fixtures?|reports?|reset|migrate|migrations?|seed|seeds|prepare|pre|post|init|open|drop|create|delete|remove|deploy|publish|record|list|dry|dryrun|env|docker|containers?|mocks?|stubs?|bench|benchmarks?|perf|help|ui|only|skip|none|noop|fix|format|fmt|docs?|imonials|ing|er)$/iu;
const script = (name) => /^(?:t|tst|test)$/u.test(name) || (/^test[:\-_.]/u.test(name) && !name.slice(4).split(/[:\-_.]+/u).some((part) => CHORE.test(part)));
const envName = (value) => value.split(",").every((name) => /^(?:py[\d.]*|pypy[\d.]*|all|(?:unit|integration|e2e|func\w*)?-?tests?(?:s|[-_(.\d].*)?)$/iu.test(name) && !name.split(/[-_:.]+/u).some((part) => CHORE.test(part)));

function tokens(text) {
  const found = [];
  for (const [, double, single, plain] of text.matchAll(/((?:[^\s"']*"[^"]*")+[^\s"']*)|((?:[^\s"']*'[^']*')+[^\s"']*)|(\S+)/gu)) {
    found.push(double !== undefined ? double.replaceAll('"', "") : single !== undefined ? single.replaceAll("'", "") : plain);
  }
  return found;
}
// Another folder's code is not the code this note is tied to.
const elsewhere = (value) => /^(?:\.\.(?:[\\/]|$)|[\\/~]|[A-Za-z]:|file:)/u.test(value) || /[\\/]\.\.(?:[\\/]|$)/u.test(value);
function known(rest, allowed) {
  const names = words(allowed);
  return rest.every((token) => {
    if (token === "--" || names.has(token) || /^(?:--watch(?:All)?=false|--no-watch)$/u.test(token)) return !elsewhere(token);
    if (!token.startsWith("-") || token === "-") return !elsewhere(token);
    const [name, value] = [token.split("=")[0], token.includes("=") ? token.slice(token.indexOf("=") + 1) : ""];
    return (names.has(name) || names.has(/^(-[a-zA-Z])\d+$/u.exec(name)?.[1])) && !elsewhere(value) && !/^(?:0|false|no|none)$/iu.test(["--run", "--bail", "--test", "--exit"].includes(name) ? value : "");
  });
}
// The words that are neither options nor their values.
function goals(rest, valued = "") {
  const found = [];
  for (let index = 0; index < rest.length; index += 1) {
    if (!rest[index].startsWith("-")) found.push(rest[index]);
    else if (words(valued).has(rest[index]) || (/^(?:-j|--jobs|-O)$/u.test(rest[index]) && /^\d+$/u.test(rest[index + 1] ?? ""))) index += 1;
  }
  return found;
}
const pytest = (rest) => known(rest, PY);
function runner([name, ...rest]) {
  if (["jest", "vitest", "mocha", "ava"].includes(name)) return !["list", "bench", "init", "typecheck", "related", "watch", "dev", "ui", "reset-cache"].includes(rest[0]) && known(rest, JS);
  if (name === "playwright") return rest[0] === "test" && known(rest.slice(1), JS);
  if (name === "cypress") return rest[0] === "run" && known(rest.slice(1), JS);
  return false;
}
// The same tool under the name each system gives it: .\gradlew.bat, npm.cmd, vendor/bin/phpunit.
const plainName = (name) => name.replaceAll("\\", "/").replace(/\.(?:cmd|bat|exe)$/iu, "").replace(/^(?:\.\/)?(?:(?:vendor\/|node_modules\/\.|)bin\/(?=phpunit$|pest$|jest$|vitest$|mocha$|ava$|rspec$|rake$|rails$)|(?=(?:mvnw|gradlew)$))/u, "");
function isTestRun([called, ...rest]) {
  const name = plainName(called);
  if (["npm", "pnpm", "yarn", "bun"].includes(name)) {
    let at = 0;
    const pm = words(PM);
    while (rest[at]?.startsWith("-")) {
      const option = rest[at].split("=")[0];
      if (!pm.has(option) || elsewhere(rest[at].slice(option.length + 1))) return false;
      at += ["-w", "--workspace", "--filter", "-F", "--loglevel", "--reporter"].includes(rest[at]) ? 2 : 1;
    }
    if (name === "yarn" && rest[at] === "workspace") at += 2;
    if (["run", "exec", "dlx", "run-script"].includes(rest[at])) { at += 1; while (pm.has(rest[at]?.split("=")[0])) at += 1; if (rest[at] === "--") at += 1; }
    if (runner(rest.slice(at))) return true;
    return script(rest[at] ?? "") && known(rest.slice(at + 1), `${JS} ${NODE} ${PY} ${PM}`.replace(" -C ", " "));
  }
  if (["npx", "bunx"].includes(name)) { while (["-y", "--yes", "--no-install", "--no", "--"].includes(rest[0])) rest.shift(); return runner(rest); }
  if (runner([name, ...rest])) return true;
  if (name === "pytest") return pytest(rest);
  if (["uv", "poetry", "pipenv", "hatch"].includes(name)) { if (rest.shift() !== "run") return false; return rest[0] === "pytest" ? pytest(rest.slice(1)) : /^python[\d.]*$/u.test(rest[0] ?? "") && isTestRun(rest); }
  if (/^(?:python[\d.]*|py)$/u.test(name)) { if (/^-\d/u.test(rest[0] ?? "") && name === "py") rest.shift(); return rest[0] === "-m" && ["pytest", "unittest"].includes(rest[1]) && pytest(rest.slice(2)); }
  if (name === "tox" || name === "nox") {
    const flag = name === "tox" ? "-e" : "-s", at = rest.findIndex((token) => token === flag || token.startsWith(`${flag}=`));
    if (!rest.length) return true;
    if (at < 0 || at > 1 || (at === 1 && !["run", "-q"].includes(rest[0]))) return rest.length === 1 && ["run", "-q"].includes(rest[0]);
    const named = rest[at].includes("=") ? [rest[at].split("=")[1]] : [rest[at + 1] ?? ""], tail = rest.slice(at + (rest[at].includes("=") ? 1 : 2));
    return named.every(envName) && (!tail.length || (tail[0] === "--" && pytest(tail.slice(1))));
  }
  if (["phpunit", "pest", "rspec"].includes(name)) return known(rest, RUBY);
  if (name === "rails" || (name === "php" && rest.shift() === "artisan")) return rest[0] === "test" && known(rest.slice(1), RUBY);
  if (name === "bundle") return rest.shift() === "exec" && (rest[0] === "rspec" || rest[0] === "rake") && isTestRun(rest);
  if (name === "rake") return rest.length === 1 && script(rest[0]);
  if (name === "ctest") return known(rest, CTEST);
  if (name === "node") { const at = rest.indexOf("--test"); return at >= 0 && rest.slice(0, at).every((token, index) => token.startsWith("-") || !token.endsWith("js") || /^(?:-r|--(?:import|require|loader))$/u.test(rest[index - 1] ?? "")) && known(rest.filter((_, index) => index !== at), NODE); }
  if (name === "cargo") return rest[0] === "test" ? known(rest.slice(1), CARGO) : rest[0] === "nextest" && rest[1] === "run" && known(rest.slice(2), CARGO);
  if (name === "go") return rest[0] === "test" && !/(?:^| )-(?:test\.)?count[= ]0(?: |$)/u.test(rest.join(" ")) && known(rest.slice(1), GO);
  if (name === "dotnet") return rest[0] === "test" && known(rest.slice(1), DOTNET);
  if (["mix", "swift", "flutter", "dart", "deno"].includes(name)) return rest[0] === "test" && rest[1] !== "list" && known(rest.slice(1), OTHER);
  if (/^mvnw?$/u.test(name)) {
    const extra = rest.filter((token) => !/^-D(?:it\.)?test=[\w.*#,+-]+$/u.test(token)), named = goals(extra, "-T -pl --projects --threads");
    return known(extra, MVN) && named.some((goal) => ["test", "verify"].includes(goal)) && named.every((goal) => ["clean", "compile", "package", "install", "test", "verify"].includes(goal));
  }
  if (/^gradlew?$/u.test(name)) {
    const named = goals(rest, "--tests --console --warning-mode --max-workers").map((task) => task.split(":").at(-1));
    return known(rest, GRADLE) && named.some((task) => ["test", "check"].includes(task)) && named.every((task) => ["clean", "cleanTest", "assemble", "build", "test", "check", "integrationTest"].includes(task));
  }
  if (name === "make") {
    const named = goals(rest), targets = named.filter((word) => !/^\w+=/u.test(word));
    return known(rest, MAKE) && targets.length > 0 && targets.every((target) => target === "check" || script(target)) && !named.some((word) => /^\w*(?:skip|no_?test|dry|flags)/iu.test(word));
  }
  return false;
}
// A closing 2>&1 only joins the two outputs. It keeps the exit code, so it is the same run.
// Spaces inside quotes belong to the command, so those are left as typed.
export const sameRun = (value) => { const text = String(value ?? "").trim(); return (/["']/u.test(text) ? text : text.replace(/[ \t]+/gu, " ")).replace(/\s+2>&1$/u, ""); };
// A pipe, a second command, a variable or a watcher makes the exit code mean something else.
export function testCommand(value) {
  const command = sameRun(value);
  // A backslash inside a path is a Windows path. Anywhere else it is a shell's escape.
  const shown = command.replace(/(?<=[\w.])\\(?=[\w.])/gu, "/");
  if (!command || command.length > 400 || /[\r\n|;<>`&$\\{}@!^]/u.test(shown.replace(/'[^'\r\n|;<>`&$\\!^]*'|"[^"\r\n|;<>`&$\\!^]*"/gu, "")) || /["'][^"']*[\r\n|;<>`&$!^][^"']*["']/u.test(command)) return null;
  if (/%\w+%|[()#]/u.test(command.replace(/'[^']*'|"[^"]*"/gu, "")) || (command.match(/"/gu)?.length ?? 0) % 2 || (!command.includes('"') && (command.match(/'/gu)?.length ?? 0) % 2)) return null;
  // The command is saved as typed, so one that carries a secret is not saved at all.
  if (/(?:key|token|secret|passw(?:or)?d|credential|auth)[\w-]*[= ]/iu.test(command) || /\w:\/\/[^\s/@]*:[^\s/@]*@/u.test(command)) return null;
  const list = tokens(command);
  while (/^[A-Z_][A-Z0-9_]*=/u.test(list[0] ?? "")) if (!HARMLESS.test(list.shift())) return null;
  return list.length && isTestRun(list) ? command : null;
}
// Agents often write `cd app && npm test`. That is still one test run, in app.
export function testRun(value) {
  const moved = /^\s*cd\s+("[^"$`]+"|'[^']+'|[^\s"'$`;&|]+)\s*&&\s*(.+)$/su.exec(String(value ?? ""));
  const command = testCommand(moved ? moved[2] : value);
  return command ? { command, folder: moved ? moved[1].replace(/^["']|["']$/gu, "") : null } : null;
}
// What a run that ended without an error printed about its tests: "tests" when it names at least
// one that passed, "failed" when it names a failure, "nothing" when it ran none, else "unknown".
// An exit code of 0 alone is no proof: a wrong filter or a stale make target ends well too.
export function runEvidence(text) {
  let seen = false, passed = 0, failed = 0, empty = false;
  const add = (good, bad = 0) => { seen = true; passed += Math.max(0, Number(good)); failed += Number(bad); };
  for (const line of String(text ?? "").replace(/\u001b\[[\d;]*m/gu, "").split(/\r?\n/u)) {
    let found;
    if ((found = /^(?:#|ℹ)\s+(pass|fail)\s+(\d+)$/u.exec(line))) add(found[1] === "pass" ? found[2] : 0, found[1] === "fail" ? found[2] : 0);
    else if ((found = /^\s*(\d+) (pass|fail|passing|failing)\b/u.exec(line))) add(found[2].startsWith("pass") ? found[1] : 0, found[2].startsWith("fail") ? found[1] : 0);
    else if ((found = /Tests run:\s*(\d+), Failures:\s*(\d+)(?:, Errors:\s*(\d+))?(?:, Skipped:\s*(\d+))?/u.exec(line))) add(found[1] - found[2] - (found[3] ?? 0) - (found[4] ?? 0), Number(found[2]) + Number(found[3] ?? 0));
    else if ((found = /tests passed, (\d+) tests? failed out of (\d+)/u.exec(line))) add(found[2] - found[1], found[1]);
    else if ((found = /(\d+) (?:examples?|tests?), (?:with (?:\d+ tests? skipped and )?)?(\d+) failures?/u.exec(line))) add(found[1] - found[2], found[2]);
    else if ((found = /Failed:\s*(\d+), Passed:\s*(\d+)/u.exec(line))) add(found[2], found[1]);
    else if ((found = /^(?:Ran (\d+) tests? in|OK \((\d+) tests?|\s+Passed:\s*(\d+)$)/u.exec(line))) add(found[1] ?? found[2] ?? found[3]);
    else if (/^testing: warning: no tests to run/u.test(line)) empty = true;
    else if (/^ok\s+\S+\s/u.test(line) && !/^ok \|/u.test(line)) { add(empty || /\[no tests to run\]/u.test(line) ? 0 : /^ok\s+\d+\s/u.test(line) && /# skip/iu.test(line) ? 0 : 1); empty = false; }
    else if (/"Action":"(?:pass|fail)"/u.test(line) && /"Test":/u.test(line)) add(/"pass"/u.test(line) ? 1 : 0, /"fail"/u.test(line) ? 1 : 0);
    else if (/^not ok \d+/u.test(line)) add(0, /# (?:todo|skip)/iu.test(line) ? 0 : 1);
    else if (/All tests passed!/u.test(line)) add(1);
    else if (!/^\s*(?:Test (?:Suites|Files)|Snapshots?)\b/u.test(line)) {
      const good = /(\d+) (?:tests? )?passed\b/u.exec(line)?.[1], bad = /(\d+) (?:tests? )?failed\b/u.exec(line)?.[1];
      if (good !== undefined) add(good, bad ?? 0);
      else if (/^\s*Tests:?\s+.*\d+ (?:skipped|failed|todo|total)/u.test(line)) add(0, bad ?? 0);
    }
  }
  if (seen) return failed ? "failed" : passed ? "tests" : "nothing";
  return /no tests? (?:to run|(?:were )?(?:found|ran|run|matched|executed))|no test matches|\[no test files\]|collected 0 items|no (?:projects|packages) matched|no workspaces found|^make(?:\[\d+\])?: (?:.* is up to date|nothing to be done)/imu.test(String(text ?? "")) ? "nothing" : "unknown";
}
