// Which shell commands are test runs. Shared by the core and the host hooks,
// so a hook can ignore everything else without starting Lodestar.
const RUNNERS = [
  /^(?:npm|pnpm|yarn|bun)(?:\s+(?:run|exec|dlx|-w\s+\S+|--\S+))*\s+(?:t|tst|test|test[:\-_.\w]*|vitest|jest|mocha|playwright\s+test)(?:\s|$)/u,
  /^(?:npx|bunx)(?:\s+-\S+)*\s+(?:vitest|jest|mocha|ava|playwright\s+test|cypress\s+run)(?:\s|$)/u,
  /^(?:vitest|jest|mocha|ava|pytest|tox|nox|phpunit|rspec|ctest)(?:\s|$)/u,
  /^node(?:\s+--?\S+)*\s+--test(?:\s|$)/u, /^node\s+--test(?:\s|$)/u,
  /^(?:python3?|py)(?:\s+-\d\S*)?\s+-m\s+(?:pytest|unittest)(?:\s|$)/u, /^(?:uv|poetry|pipenv|hatch)\s+run\s+(?:python\s+-m\s+)?pytest(?:\s|$)/u,
  /^(?:cargo|go|dotnet|mix|swift|flutter|dart|deno)\s+(?:test|nextest\s+run)(?:\s|$)/u,
  /^(?:mvn|mvnw|\.\/mvnw|gradle|gradlew|\.\/gradlew)(?:\s+\S+)*\s+(?:test|check|verify)(?:\s|$)/u,
  /^(?:bundle\s+exec\s+)?(?:rspec|rake\s+test)(?:\s|$)/u, /^make\s+(?:test|check)(?:\s|$)/u,
];
// A closing 2>&1 only joins the two outputs. It keeps the exit code, so it is the same run.
export const sameRun = (value) => String(value ?? "").trim().replace(/[ \t]+/gu, " ").replace(/ 2>&1$/u, "");
// A pipe, a second command or a watcher makes the exit code mean something else.
export function testCommand(value) {
  const typed = sameRun(value);
  if (/[\r\n]/u.test(typed)) return null;
  const command = typed.replace(/\s+/gu, " ");
  if (!command || command.length > 400 || /[|;<>`&]|\$\(|(?:^|\s)--?(?:watch\w*|ui)\b/u.test(command)) return null;
  // These end well without running a test, and so do scripts that only start something.
  if (/(?:^|\s)(?:-h|-V|--?(?:help|version|list[\w-]*|no-?run|collect-?only|co|dry-?run|setup-(?:only|plan)|fixtures|markers|show-?config|clear-?cache|if-present|pass-?with-?no-?tests|init))(?:[=\s]|$)/iu.test(command)
    || /^(?:make)\b.*\s-n(?:\s|$)/u.test(command) || /\stest[\w:.-]*[:.\-_](?:server?|start|stop|watch|debug|setup|teardown|up|down|install|build|clean|update|lint|types?|data|gen(?:erate)?|fixtures?|report)(?:[:.\-_\s]|$)/iu.test(command)) return null;
  // The command is saved as typed, so one that carries a secret is not saved at all.
  if (/(?:key|token|secret|passw(?:or)?d|credential|auth)[\w-]*[= ]/iu.test(command)) return null;
  if (/\w:\/\/[^\s/@]*:[^\s/@]*@/u.test(command)) return null;
  const bare = command.replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/u, "");
  return RUNNERS.some((rule) => rule.test(bare)) ? command : null;
}
// Agents often write `cd app && npm test`. That is still one test run, in app.
export function testRun(value) {
  const moved = /^\s*cd\s+("[^"$`]+"|'[^']+'|[^\s"'$`;&|]+)\s*&&\s*(.+)$/su.exec(String(value ?? ""));
  const command = testCommand(moved ? moved[2] : value);
  return command ? { command, folder: moved ? moved[1].replace(/^["']|["']$/gu, "") : null } : null;
}
