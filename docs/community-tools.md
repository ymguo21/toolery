# Community tools

Tools written by people outside the project. Each lives in its author's own repository; the project does not review, build or host them. Read [SECURITY.md](../SECURITY.md) for what installing a tool means, and check the actions a tool declares before you install it.

To install one, download its installable folder (the repository itself for tools that need no build, otherwise the built folder the author publishes) and choose it with **Install Tool…** (the **+** under the tool list) on the Tools page of Toolery's main window. The app refuses a folder that lacks a file the manifest names, such as an unbuilt source folder.

## Adding your tool

Open a pull request against [this repository](https://github.com/ymguo21/toolery) that adds one row to the table below, in alphabetical order by name:

| Column | Content |
|---|---|
| Tool | The tool's name. |
| What it does | One sentence. |
| Repository | A link to the tool's repository. |
| Author | Your name or handle. |

A tool is listed when:

- `toolery check` reports no problems, and `toolery build` builds it (see [Creating tools](creating-tools.md#7-building-and-sharing));
- its repository has a README that says what the tool does, what input it takes, which actions it declares and why, and how to install it;
- it declares only the actions its view uses;
- its id does not collide with a bundled tool or a tool already listed.

To remove or update your row, open another pull request.

## Tools

| Tool | What it does | Repository | Author |
|---|---|---|---|
