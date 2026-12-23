# AgentInterop history core

This package owns the read-only transcript index. Its worker receives all locations
and the resolved workspace catalog in its invocation, so importing the package does
not read environment variables or open state.

The index is private, derived state. Source session files are never modified.
