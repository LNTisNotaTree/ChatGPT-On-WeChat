import fs from "fs";
import path from "path";

// a single question-answer exchange recorded in a team workspace
export interface TeamTurn {
  // display name of the team member who asked
  speaker: string;
  // what the team member asked
  question: string;
  // what the bot answered
  answer: string;
  // when the exchange happened (unix milliseconds)
  timestamp: number;
}

// a team workspace: the shared conversation context of one group chat
interface TeamWorkspace {
  turns: TeamTurn[];
}

// on-disk layout of the team workspace file
interface TeamWorkspaceFile {
  version: number;
  workspaces: Record<string, TeamWorkspace>;
}

// current on-disk format version
const TEAM_WORKSPACE_FILE_VERSION = 1;

// store of shared team conversation contexts, keyed by group chat
// persisted to disk so team memory survives bot restarts and redeployments
export class TeamWorkspaceStore {
  private filePath: string;
  private maxTurns: number;
  private workspaces: Record<string, TeamWorkspace> = {};

  constructor(filePath: string, maxTurns: number) {
    this.filePath = filePath;
    this.maxTurns = maxTurns > 0 ? maxTurns : 20;
    this.load();
  }

  // number of team workspaces currently known
  get size(): number {
    return Object.keys(this.workspaces).length;
  }

  // get the recorded conversation turns of a team workspace (oldest first)
  getTurns(key: string): TeamTurn[] {
    return this.workspaces[key]?.turns ?? [];
  }

  // record one question-answer exchange into a team workspace and persist it
  recordExchange(
    key: string,
    speaker: string,
    question: string,
    answer: string
  ): void {
    let workspace = this.workspaces[key];
    if (!workspace) {
      workspace = { turns: [] };
      this.workspaces[key] = workspace;
    }
    workspace.turns.push({ speaker, question, answer, timestamp: Date.now() });
    // keep only the most recent turns to bound memory and file size
    if (workspace.turns.length > this.maxTurns) {
      workspace.turns = workspace.turns.slice(-this.maxTurns);
    }
    this.save();
  }

  // load persisted team workspaces from disk
  // a missing or corrupt file falls back to an empty store instead of crashing
  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        return;
      }
      const raw = fs.readFileSync(this.filePath, "utf8");
      const data = JSON.parse(raw) as TeamWorkspaceFile;
      if (!data || typeof data.workspaces !== "object" || !data.workspaces) {
        return;
      }
      for (const [key, workspace] of Object.entries(data.workspaces)) {
        if (!workspace || !Array.isArray(workspace.turns)) {
          continue;
        }
        // keep only well-formed turns, bounded to the configured history size
        const turns = workspace.turns
          .filter(
            (turn) =>
              turn &&
              typeof turn.question === "string" &&
              typeof turn.answer === "string"
          )
          .map((turn) => ({
            speaker: typeof turn.speaker === "string" ? turn.speaker : "",
            question: turn.question,
            answer: turn.answer,
            timestamp: typeof turn.timestamp === "number" ? turn.timestamp : 0,
          }))
          .slice(-this.maxTurns);
        this.workspaces[key] = { turns };
      }
    } catch (e) {
      console.error(
        `❌ Failed to load team workspaces from ${this.filePath}: ${e}`
      );
      this.workspaces = {};
    }
  }

  // persist all team workspaces to disk
  // write to a temp file then rename, so a crash mid-write never corrupts the store
  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const data: TeamWorkspaceFile = {
        version: TEAM_WORKSPACE_FILE_VERSION,
        workspaces: this.workspaces,
      };
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(tmpPath, this.filePath);
    } catch (e) {
      console.error(
        `❌ Failed to save team workspaces to ${this.filePath}: ${e}`
      );
    }
  }
}
