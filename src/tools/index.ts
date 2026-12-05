import {
  editFileTool,
  readDirectoryTool,
  readFileTool,
  searchContentTool,
  writeFileTool,
} from './files/index.ts';
import { runCommandTool } from './commands/index.ts';
import { ToolResultStore } from './results/index.ts';
import type { Tool, ToolApprovalHandler } from './types.ts';

interface CreateToolsOptions {
  directory?: string;
  results: ToolResultStore;
  approval?: ToolApprovalHandler;
}

/**
 * 创建绑定到指定工作目录的默认工具集
 */
export function createTools({
  directory = process.cwd(),
  results,
  approval,
}: CreateToolsOptions): Tool[] {
  return [
    readFileTool(directory),
    writeFileTool(directory),
    editFileTool(directory),
    readDirectoryTool(directory, results),
    searchContentTool(directory),
    runCommandTool({
      directory,
      results,
      ...(approval === undefined ? {} : { approval }),
    }),
  ];
}

export { defineTool } from './define.ts';
export {
  checkToolRequirements,
  type ToolRequirementIssue,
} from './system.ts';
export {
  editFileTool,
  readDirectoryTool,
  readFileTool,
  searchContentTool,
  writeFileTool,
} from './files/index.ts';
export { runCommandTool } from './commands/index.ts';
export { ToolResultStore } from './results/index.ts';
export type {
  Tool,
  ToolApprovalHandler,
  ToolApprovalRequest,
  ToolDefinition,
  ToolDiff,
  ToolDiffLine,
  ToolDiffLineKind,
  ToolDisplay,
  ToolDisplayInput,
  ToolExecutionContext,
  ToolRequirement,
  ToolResult,
} from './types.ts';
export type { ToolResultArtifact } from './results/index.ts';
