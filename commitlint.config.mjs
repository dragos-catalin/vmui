// Conventional Commits — the rule set the history already follows
// (feat / fix / docs / chore / style / refactor / perf / test / build / ci / revert).
//
// Run it with @commitlint/cli once that is a devDependency:
//   pnpm exec commitlint --from origin/main
// There is no commit-msg hook wired yet (this repo has no husky/lefthook), so this
// file is the shared rule set a hook or a CI step should use.
export default {
  rules: {
    "type-enum": [
      2,
      "always",
      [
        "feat",
        "fix",
        "docs",
        "style",
        "refactor",
        "perf",
        "test",
        "build",
        "ci",
        "chore",
        "revert",
      ],
    ],
    "type-empty": [2, "never"],
    "type-case": [2, "always", "lower-case"],
    "scope-case": [2, "always", "lower-case"],
    "subject-empty": [2, "never"],
    "subject-full-stop": [2, "never", "."],
    "header-max-length": [2, "always", 100],
  },
};
