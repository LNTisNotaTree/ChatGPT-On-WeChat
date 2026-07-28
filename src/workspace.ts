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
  // display name (group chat topic) this workspace is anchored on
  topic: string;
  // last room id seen for this workspace (re-attaches the same group exactly
  // on puppets with stable room ids; a hint only on the web puppet)
  lastRoomId: string;
  turns: TeamTurn[];
}

// on-disk layout of the team workspace file
interface TeamWorkspaceFile {
  version: number;
  workspaces: Record<string, TeamWorkspace>;
}

// current on-disk format version
// v1 stored { turns } keyed by topic; v2 adds { topic, lastRoomId } so
// same-named groups can be disambiguated
const TEAM_WORKSPACE_FILE_VERSION = 2;

// store of shared team conversation contexts, keyed by group chat
// persisted to disk so team memory survives bot restarts and redeployments
export class TeamWorkspaceStore {
  private filePath: string;
  private maxTurns: number;
  private workspaces: Record<string, TeamWorkspace> = {};
  // session-only binding of live room ids to workspace keys
  // guarantees two different rooms never share one workspace,
  // even when they have the same display name
  private roomBindings: Map<string, string> = new Map();

  constructor(filePath: string, maxTurns: number) {
    this.filePath = filePath;
    this.maxTurns = maxTurns > 0 ? maxTurns : 20;
    this.load();
  }

  // number of team workspaces currently known
  get size(): number {
    return Object.keys(this.workspaces).length;
  }

  // resolve which workspace a live group chat belongs to
  // - a room seen before in this session keeps its workspace (even if renamed:
  //   the memory follows the group to its new name)
  // - otherwise the room re-attaches to a stored workspace with the same name,
  //   preferring an exact room-id match, and never one already claimed by
  //   another live room — a second distinct group with the same name gets its
  //   own separate workspace instead of leaking into the first one
  resolveWorkspaceKey(roomId: string, topic: string): string {
    const name = topic || roomId;
    // room already bound in this session: keep following the same room
    const boundKey = this.roomBindings.get(roomId);
    if (boundKey && this.workspaces[boundKey]) {
      if (this.workspaces[boundKey].topic !== name) {
        // group renamed while the bot is running: move memory to the new name
        return this.rebindWorkspace(boundKey, name, roomId);
      }
      return boundKey;
    }
    // find a stored workspace for this name that no other live room claimed
    const claimedKeys = new Set(this.roomBindings.values());
    let key: string | undefined;
    for (const [candidateKey, workspace] of Object.entries(this.workspaces)) {
      if (workspace.topic !== name) {
        continue;
      }
      if (workspace.lastRoomId === roomId) {
        // exact same room as recorded: always the right workspace
        key = candidateKey;
        break;
      }
      if (key === undefined && !claimedKeys.has(candidateKey)) {
        key = candidateKey;
      }
    }
    // no re-attachable workspace: create a fresh one
    // (key gets a " #N" suffix if the name is already taken)
    if (key === undefined) {
      key = this.vacantKey(name);
      this.workspaces[key] = { topic: name, lastRoomId: roomId, turns: [] };
    }
    const workspace = this.workspaces[key];
    workspace.topic = name;
    workspace.lastRoomId = roomId;
    this.roomBindings.set(roomId, key);
    this.save();
    return key;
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
      workspace = { topic: key, lastRoomId: "", turns: [] };
      this.workspaces[key] = workspace;
    }
    workspace.turns.push({ speaker, question, answer, timestamp: Date.now() });
    // keep only the most recent turns to bound memory and file size
    if (workspace.turns.length > this.maxTurns) {
      workspace.turns = workspace.turns.slice(-this.maxTurns);
    }
    this.save();
  }

  // find an unused workspace key for a group name ("name", "name #2", ...)
  private vacantKey(name: string): string {
    if (!this.workspaces[name]) {
      return name;
    }
    let n = 2;
    while (this.workspaces[`${name} #${n}`]) {
      n++;
    }
    return `${name} #${n}`;
  }

  // move a workspace to a new group name, keeping its memory
  private rebindWorkspace(
    oldKey: string,
    newName: string,
    roomId: string
  ): string {
    const workspace = this.workspaces[oldKey];
    delete this.workspaces[oldKey];
    const newKey = this.vacantKey(newName);
    workspace.topic = newName;
    workspace.lastRoomId = roomId;
    this.workspaces[newKey] = workspace;
    this.roomBindings.set(roomId, newKey);
    this.save();
    return newKey;
  }

  // load persisted team workspaces from disk (v1 and v2 formats)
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
        this.workspaces[key] = {
          // v1 entries had no topic/lastRoomId: the key was the topic
          topic:
            typeof workspace.topic === "string" && workspace.topic
              ? workspace.topic
              : key,
          lastRoomId:
            typeof workspace.lastRoomId === "string"
              ? workspace.lastRoomId
              : "",
          turns,
        };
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
