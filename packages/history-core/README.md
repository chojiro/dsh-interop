# AgentInterop history core

This package owns the read-only transcript index. Its worker receives all locations
and the resolved workspace catalog in its invocation, so importing the package does
not read environment variables or open state.

The index is private, derived state. Source session files are never modified.

Refresh results and session listings report how many conversations were
discovered and which recorded working directories were left out because no
workspace matched them. The directories, not the unmatched conversation text,
are what a setup screen can offer for workspace registration.
