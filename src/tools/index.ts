import {
  editFileTool,
  readDirectoryTool,
  readFileTool,
  searchContentTool,
  writeFileTool,
} from './files/index.ts';
import { ToolResultStore } from './results/index.ts';
import type { Tool } from './types.ts';

interface CreateToolsOptions {
  directory?: string;
  results: ToolResultStore;
}

/**
 * 创建绑定到指定工作目录的默认工具集
 */
export function createTools({
  directory = process.cwd(),
  results,
}: CreateToolsOptions): Tool[] {
  return [
    readFileTool(directory),
    writeFileTool(directory),
    editFileTool(directory),
    readDirectoryTool(directory, results),
    searchContentTool(directory),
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
export { ToolResultStore } from './results/index.ts';
export type {
  Tool,
  ToolDefinition,
  ToolDiff,
  ToolDiffLine,
  ToolDiffLineKind,
  ToolDisplay,
  ToolDisplayInput,
  ToolRequirement,
  ToolResult,
} from './types.ts';
export type { ToolResultArtifact } from './results/index.ts';
