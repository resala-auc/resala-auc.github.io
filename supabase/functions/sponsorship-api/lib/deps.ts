// Pinned third-party imports, in one place so versions stay consistent.
// The MCP SDK and zod versions match Supabase's "Deploy MCP servers" guide.
export { createMcpHandler, McpServer } from "npm:@modelcontextprotocol/server@2.4.0";
export { z } from "npm:zod@4.3.6";
export { default as postgres } from "npm:postgres@3.4.7";
