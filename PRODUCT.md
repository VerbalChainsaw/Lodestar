# Lodestar Loader and Manager
<!-- impeccable:product-schema 1 -->

## Platform

Windows desktop (native WPF); companion terminal interface.

## Stack

Architecture delegated by the Director: existing .NET 10 / WPF and installed Node/Lodestar. No new dependency installation. See the [shared implementation contract](docs/README.md#shared-implementation-contract), [AGENTS.md](AGENTS.md), [the desktop guide](desktop/README.md), and [the schema reference](docs/schema.md). The original rejected-architectures record is a separate historical handoff artifact, not a file shipped with this checkout.

## Users and purpose

The Director needs to see what projects exist, when Lodestar recorded updates, the latest recorded status, activity, evidence and history, and make their own corrections. The two requested interfaces are Lodestar Loader (LL), a separate polished desktop program, and Lodestar Manager (LM), menu-driven terminal functions in Lodestar.

## Operating context

Windows, local data, many development projects, concurrent agent updates. The existing Lodestar executable, universal records and guarded writes remain authoritative. Inspect current source and concurrent work before a change; dated handoffs do not establish the current baseline.

## Product principles

- Open and close without a persistent service or cleanup ritual. Installation and updates use the explicit package installer.
- Show the origin and meaning of status and time; missing facts remain missing.
- Guard human corrections against concurrent changes and preserve history.
- Discover shared capabilities from the core rather than drift between two menus.
- Keep browsing fast through background reads, in-memory filtering and lazy details.

## Evidence and limits

Query the selected store for current project counts and recorded status; historical discovery counts are not a live inventory. No universal project status exists. Recorded updates differ from filesystem changes and current worker liveness. Use [the documentation index](docs/README.md), [operator recipes](docs/operator-recipes.md), [current package notes](docs/releases/v3.1.0.md), and [installation guidance](docs/installation.md). Original design and verification snapshots remain in Git history or separate handoffs. Check the installed core and native adapter independently before asserting live deployment or acceptance.

## Accessibility

Native keyboard interaction, visible focus, accessible control labels, color plus text status, readable density, resizing and high-DPI layout.

## Operator-console redesign, confirmed 2026-09-28

The Director requests a dense, elegant, feature-rich operator console with sortable/groupable lists, resizable panels, a readable translation of stored records and usable editors. Health covers Lodestar only; do not collect general PC CPU/memory/disk telemetry. Appearance is dark graphite with restrained accents. Preserve native Windows operation, public CLI boundaries, conflict-safe writes and all prior working functions. The Director also authorized all H01-H06 hardening items. This source file owns the product direction. Runtime and delivery observations belong in the current task record, with their evidence; do not maintain another product copy in a task output folder.
