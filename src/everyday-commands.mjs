// The short commands people and agents type. The full JSON contract stays in cli-commands.mjs.
// --request-id names one logical save. Reuse it when you do not know whether a save
// arrived: the same save is never made twice.
const COMMON = ["--cwd", "--session", "--agent", "--harness", "--request-id"];
const define = (usage, summary, values = [], booleans = []) => ({ usage, summary, values: [...values, ...COMMON], booleans });
export const EVERYDAY = Object.freeze({
  brief: define("lodestar brief", "Show this project's saved page: next step, settled choices, what not to repeat.", ["--for-session"]),
  next: define('lodestar next "<the next step>"', "Save what to do next in this folder. Replaces the last one."),
  decide: define('lodestar decide <topic> "<choice>" --why "<reason>" [--instead-of "<current choice>"] [--by-user "<their words>"]', "Settle a choice. Changing one that another session settled needs --instead-of. The old one stays in its history.", ["--why", "--by-user", "--instead-of"]),
  tried: define('lodestar tried "<what>" --why "<what happened>" [--retry-if "<condition>"] [--worked]', "Save an attempt that failed, so nobody repeats it.", ["--why", "--retry-if"], ["--worked"]),
  "rule-out": define('lodestar rule-out "<thing>" --why "<reason>" [--by-user "<their words>"]', "Say something must not be used. If the user said so, later choices of it are stopped.", ["--why", "--by-user"]),
  blocked: define('lodestar blocked "<what stands in the way>" [--work <id>]', "Keep a blocker in view until someone clears it. Failing or going quiet never clears it.", ["--work"]),
  unblocked: define('lodestar unblocked <id> --how "<what cleared it>"', "Clear a blocker.", ["--how"]),
  done: define('lodestar done ["<what>"] [--evidence "<proof>"] [--next "<step>"]', "Close finished work. With no words it means the saved next step.", ["--evidence", "--next", "--work"]),
  note: define('lodestar note "<fact>"', "Save a short fact the next session needs."),
  look: define("lodestar look [<words> | <id>]", "Search saved notes, or read one in full."),
  tests: define("lodestar tests [check|record] [<command>]", "See whether a test already passed on exactly this code.", ["--result", "--detail", "--run"], ["--noted", "--uncounted"]),
  card: define('lodestar card doc <path> --answers "<questions>" [--section "<heading>"] | card skill <name> --use-for "<jobs>" [--path <file>]', "Say what one document or skill is for, so nobody reads the rest.", ["--answers", "--section", "--use-for", "--path"]),
  forget: define('lodestar forget <id | topic> [--by-user "<their words>"]', "Take one saved item off the page. Its history stays.", ["--by-user"]),
  settings: define("lodestar settings [<name> <value>] [--here]", "Show or change how Lodestar starts, for everything or this project only.", [], ["--here"]),
  "same-project": define("lodestar same-project <old folder> | --undo", "Tell Lodestar this folder is a project that moved or was copied. Ask the user first.", [], ["--undo"]),
  checkpoint: define("lodestar checkpoint", "Save which branch and commit this folder is on.", ["--for-session"]),
});
export function everydayHelp(name = null) {
  if (name) { const { usage, summary } = EVERYDAY[name]; return `${summary}\n${usage}`; }
  const lines = Object.entries(EVERYDAY).filter(([key]) => key !== "checkpoint").map(([, { usage, summary }]) => `${usage}\n    ${summary}`);
  return ["Lodestar keeps a project's notes between sessions.", "", ...lines, "",
    "An old database that will not open: lodestar upgrade <database>",
    "Everything else (setup, doctor, backup, handoff, find and the full JSON contract): lodestar help --full"].join("\n");
}
