# Memory Tool (`save_memory`)

This document describes the `save_memory` tool for Dial Coder.

## Description

Use `save_memory` to save and recall information across your Dial Coder sessions. With `save_memory`, you can direct the CLI to remember key details across sessions, providing personalized and directed assistance.

### Arguments

`save_memory` takes one argument:

- `fact` (string, required): The specific fact or piece of information to remember. This should be a clear, self-contained statement written in natural language.

## Context files

By default, Dial Coder discovers and loads both `DIAL.md` and `AGENTS.md` as context files. They are loaded in this order:

1. `DIAL.md` — Dial-specific instructions and memories. This remains first so Dial Coder's own instructions take priority.
2. `AGENTS.md` — shared instructions for coding agents and contributors.

The `save_memory` tool continues to write to the first configured context filename. With the default configuration, that is `DIAL.md`; it does not append memories to `AGENTS.md`.

You can replace the default filename list with `context.fileName` in your settings. The setting accepts a filename or an ordered array of filenames. When configured, discovery uses that list instead of the defaults, and `save_memory` writes to its first entry.

## How to use `save_memory` with Dial Coder

The tool appends the provided `fact` to the context file in the user's home directory (`~/.dial/DIAL.md` by default). The filename can be configured via `context.fileName`.

Once added, the facts are stored under a `## Dial Added Memories` section. This file is loaded as context in subsequent sessions, allowing the CLI to recall the saved information.

Usage:

```
save_memory(fact="Your fact here.")
```

### `save_memory` examples

Remember a user preference:

```
save_memory(fact="My preferred programming language is Python.")
```

Store a project-specific detail:

```
save_memory(fact="The project I'm currently working on is called 'qwen-code'.")
```

## Important notes

- **General usage:** This tool should be used for concise, important facts. It is not intended for storing large amounts of data or conversational history.
- **Memory file:** The memory file is a plain text Markdown file, so you can view and edit it manually if needed.
