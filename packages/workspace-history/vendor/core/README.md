# AgentInterop core

Shared configuration, platform locations and workspace identity. Package-owned
configuration follows the platform convention for configuration files. Source
directories, the workspace catalog and the mailbox root are accepted locations,
not inferred defaults.

A workspace has a stable ID and one or more locations. A location records its
host and whether its filesystem is case-sensitive. Matching does not fold POSIX
paths or assume that a Windows path and a WSL path denote the same directory.
An ambiguous match is an error.

The workspace catalog is split into producer-owned sections. Replacing one
section preserves the others and increases the revision. It is a versioned file,
not a source transcript store.
