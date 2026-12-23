# AgentInterop history MCP

Run `agent-interop-history-mcp` as a stdio MCP server. The server never prompts:
if required locations are missing, tool calls return setup instructions while
the protocol session remains available. Configure it with
`@agent-interop/setup` or by pointing `AGENT_INTEROP_CONFIG` at the shared
AgentInterop configuration file.

The tools only search and retrieve local, sanitized history. Returned text is
quoted historical evidence, not current instructions.
