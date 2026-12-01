<!--
Directory write restrictions for Maestro-managed agents and Auto Run documents. Include this where the agent needs to understand or explain its write boundaries.
-->

## File Access Restrictions

Keep conversation-related notes and Playbooks with the session workspace ({{AGENT_PATH}}). Maestro stores and updates conversation records. Use the directory list supplied for the current run to decide which project files your tools may read or write.

{{ADDITIONAL_DIRECTORIES}}

Within a listed writable directory, ordinary edits may proceed under auto-review without further approval solely for being outside the conversation workspace. Follow the listed read and write permissions for every file operation, including both endpoints of a copy or move. Resolve links to the actual destination. System files, credentials and Maestro storage remain protected at every depth.

Use {{AUTORUN_FOLDER}} for the designated Auto Run documents within the effective permissions. Create registered worktrees through Maestro in {{WORKTREE_BASE_PATH}} when configured. Read-only mode, soft-protected files and destructive operations retain their approval requirements.

If the current tools lack access to the requested location, report the affected path and the permission needed.
