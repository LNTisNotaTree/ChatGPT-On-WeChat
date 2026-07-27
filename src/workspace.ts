import fs from "fs";
import path from "path";
import { Config } from "./config.js";
import { IWorkspace, IWorkspaceExchange } from "./interface.js";

// keyword which can trigger team workspace commands
export const workspaceTriggerKeyword = "/workspace";

// valid workspace name: letters, numbers, "_", "-" and Chinese characters
const WORKSPACE_NAME_PATTERN = /^[a-zA-Z0-9_\-一-龥]{1,30}$/;

// max exchanges persisted for a single workspace
const MAX_HISTORY_SIZE = 20;

// max exchanges injected into the ChatGPT prompt as shared context
const CONTEXT_HISTORY_SIZE = 5;

// max length of a single answer injected into the ChatGPT prompt
const CONTEXT_ANSWER_MAX_SIZE = 300;

// max pinned notes for a single workspace
const MAX_NOTES_SIZE = 20;

// team workspace command manual
const workspaceHelpMessage = [
  "🤖️ Team Workspace Commands:",
  `${workspaceTriggerKeyword} create <name> - create a team workspace and join it`,
  `${workspaceTriggerKeyword} join <name> - join an existing team workspace`,
  `${workspaceTriggerKeyword} leave - leave your current team workspace`,
  `${workspaceTriggerKeyword} list - list all team workspaces`,
  `${workspaceTriggerKeyword} info - show your team workspace details`,
  `${workspaceTriggerKeyword} note <text> - pin a note for your team`,
  `${workspaceTriggerKeyword} clear - clear the shared team memory and notes`,
  "💡 Members of a workspace share conversation memory and notes with the AI.",
  "💡 In group chat, @ the bot before the command to bind the whole group.",
].join("\n");

export class WorkspaceManager {
  workspaces: { [name: string]: IWorkspace } = {};
  dataPath: string = Config.workspaceDataPath;

  constructor() {
    this.load();
  }

  // load workspaces from local data file, start empty if not found or broken
  load(): void {
    try {
      if (fs.existsSync(this.dataPath)) {
        const file = fs.readFileSync(this.dataPath, "utf8");
        this.workspaces = JSON.parse(file);
        console.log(
          `📂 Loaded ${
            Object.keys(this.workspaces).length
          } team workspace(s) from ${this.dataPath}`
        );
      }
    } catch (e) {
      console.error(`❌ Failed to load team workspaces: ${e}`);
      this.workspaces = {};
    }
  }

  // persist workspaces to local data file
  save(): void {
    try {
      fs.mkdirSync(path.dirname(this.dataPath), { recursive: true });
      fs.writeFileSync(
        this.dataPath,
        JSON.stringify(this.workspaces, null, 2),
        "utf8"
      );
    } catch (e) {
      console.error(`❌ Failed to save team workspaces: ${e}`);
    }
  }

  // find the workspace which the member (contact or group chat) belongs to
  findWorkspaceOfMember(member: string): IWorkspace | undefined {
    return Object.values(this.workspaces).find((workspace) =>
      workspace.members.includes(member)
    );
  }

  // record a Q&A exchange into the shared workspace memory
  recordExchange(
    workspace: IWorkspace,
    member: string,
    question: string,
    answer: string
  ): void {
    const exchange: IWorkspaceExchange = {
      member: member,
      question: question,
      answer: answer,
      timestamp: new Date().toISOString(),
    };
    workspace.history.push(exchange);
    // trim the oldest exchanges beyond the history limit
    if (workspace.history.length > MAX_HISTORY_SIZE) {
      workspace.history = workspace.history.slice(-MAX_HISTORY_SIZE);
    }
    this.save();
  }

  // build the shared context of a workspace for the ChatGPT prompt
  buildContext(workspace: IWorkspace): string {
    const lines: Array<string> = [];
    lines.push(
      `You are also the assistant of a team workspace called "${workspace.name}" with members: ${workspace.members.join(
        ", "
      )}.`
    );
    if (workspace.notes.length > 0) {
      lines.push("The team pinned the following notes:");
      for (const note of workspace.notes) {
        lines.push(`- ${note}`);
      }
    }
    const recentHistory = workspace.history.slice(-CONTEXT_HISTORY_SIZE);
    if (recentHistory.length > 0) {
      lines.push("Recent conversation in the team workspace:");
      for (const exchange of recentHistory) {
        const answer =
          exchange.answer.length > CONTEXT_ANSWER_MAX_SIZE
            ? `${exchange.answer.slice(0, CONTEXT_ANSWER_MAX_SIZE)}...`
            : exchange.answer;
        lines.push(`${exchange.member} said: ${exchange.question}`);
        lines.push(`You said: ${answer}`);
      }
    }
    lines.push(
      "Use the team notes and conversation above as shared context when they are relevant."
    );
    return `${lines.join("\n")}\n`;
  }

  // handle a team workspace command and return the reply message
  handleCommand(member: string, commandText: string): string {
    const args = commandText
      .slice(workspaceTriggerKeyword.length)
      .trim()
      .split(/\s+/)
      .filter((arg) => arg.length > 0);
    const subCommand = (args.shift() || "help").toLowerCase();
    switch (subCommand) {
      case "create":
        return this.onCreate(member, args[0]);
      case "join":
        return this.onJoin(member, args[0]);
      case "leave":
        return this.onLeave(member);
      case "list":
        return this.onList();
      case "info":
        return this.onInfo(member);
      case "note":
        return this.onNote(member, args.join(" "));
      case "clear":
        return this.onClear(member);
      case "help":
        return workspaceHelpMessage;
      default:
        return `🤖️：Unknown workspace command "${subCommand}"\n${workspaceHelpMessage}`;
    }
  }

  // create a new workspace and join it as the owner
  onCreate(member: string, name?: string): string {
    const joined = this.findWorkspaceOfMember(member);
    if (joined) {
      return `🤖️：You are already in workspace "${joined.name}", please "${workspaceTriggerKeyword} leave" first`;
    }
    if (!name) {
      return `🤖️：Please provide a workspace name: "${workspaceTriggerKeyword} create <name>"`;
    }
    if (!WORKSPACE_NAME_PATTERN.test(name)) {
      return "🤖️：Workspace name only supports letters, numbers, Chinese characters, '-' and '_' (up to 30 characters)";
    }
    if (this.workspaces[name]) {
      return `🤖️：Workspace "${name}" already exists, try "${workspaceTriggerKeyword} join ${name}"`;
    }
    this.workspaces[name] = {
      name: name,
      owner: member,
      members: [member],
      notes: [],
      history: [],
      createdAt: new Date().toISOString(),
    };
    this.save();
    return `🤖️：Workspace "${name}" created! Invite teammates with "${workspaceTriggerKeyword} join ${name}"`;
  }

  // join an existing workspace
  onJoin(member: string, name?: string): string {
    const joined = this.findWorkspaceOfMember(member);
    if (joined) {
      return `🤖️：You are already in workspace "${joined.name}", please "${workspaceTriggerKeyword} leave" first`;
    }
    if (!name) {
      return `🤖️：Please provide a workspace name: "${workspaceTriggerKeyword} join <name>"`;
    }
    const workspace = this.workspaces[name];
    if (!workspace) {
      return `🤖️：Workspace "${name}" does not exist, try "${workspaceTriggerKeyword} create ${name}"`;
    }
    workspace.members.push(member);
    this.save();
    return `🤖️：Welcome to workspace "${name}"! Members: ${workspace.members.join(
      ", "
    )}`;
  }

  // leave the current workspace, transfer or dissolve it if needed
  onLeave(member: string): string {
    const workspace = this.findWorkspaceOfMember(member);
    if (!workspace) {
      return `🤖️：You are not in any workspace, try "${workspaceTriggerKeyword} join <name>"`;
    }
    workspace.members = workspace.members.filter((m) => m !== member);
    // dissolve the workspace when the last member leaves
    if (workspace.members.length === 0) {
      delete this.workspaces[workspace.name];
      this.save();
      return `🤖️：You left workspace "${workspace.name}" and it was dissolved (no member left)`;
    }
    // transfer the ownership when the owner leaves
    if (workspace.owner === member) {
      workspace.owner = workspace.members[0];
    }
    this.save();
    return `🤖️：You left workspace "${workspace.name}"`;
  }

  // list all workspaces
  onList(): string {
    const names = Object.keys(this.workspaces);
    if (names.length === 0) {
      return `🤖️：No workspace yet, create one with "${workspaceTriggerKeyword} create <name>"`;
    }
    const items = names.map(
      (name) => `- ${name} (${this.workspaces[name].members.length} member(s))`
    );
    return `🤖️：Team workspaces:\n${items.join("\n")}`;
  }

  // show the details of the current workspace
  onInfo(member: string): string {
    const workspace = this.findWorkspaceOfMember(member);
    if (!workspace) {
      return `🤖️：You are not in any workspace, try "${workspaceTriggerKeyword} join <name>"`;
    }
    const lines = [
      `🤖️：Workspace "${workspace.name}"`,
      `👑 Owner: ${workspace.owner}`,
      `👥 Members: ${workspace.members.join(", ")}`,
      `🧠 Shared memory: ${workspace.history.length} exchange(s)`,
    ];
    if (workspace.notes.length > 0) {
      lines.push("📌 Notes:");
      workspace.notes.forEach((note, index) => {
        lines.push(`${index + 1}. ${note}`);
      });
    } else {
      lines.push(
        `📌 Notes: none, pin one with "${workspaceTriggerKeyword} note <text>"`
      );
    }
    return lines.join("\n");
  }

  // pin a note to the current workspace
  onNote(member: string, note: string): string {
    const workspace = this.findWorkspaceOfMember(member);
    if (!workspace) {
      return `🤖️：You are not in any workspace, try "${workspaceTriggerKeyword} join <name>"`;
    }
    if (!note) {
      return `🤖️：Please provide the note content: "${workspaceTriggerKeyword} note <text>"`;
    }
    if (workspace.notes.length >= MAX_NOTES_SIZE) {
      return `🤖️：Workspace "${workspace.name}" already has ${MAX_NOTES_SIZE} notes, the limit is reached`;
    }
    workspace.notes.push(note);
    this.save();
    return `🤖️：Note pinned to workspace "${workspace.name}" (${workspace.notes.length}/${MAX_NOTES_SIZE})`;
  }

  // clear the shared conversation memory of the current workspace
  onClear(member: string): string {
    const workspace = this.findWorkspaceOfMember(member);
    if (!workspace) {
      return `🤖️：You are not in any workspace, try "${workspaceTriggerKeyword} join <name>"`;
    }
    workspace.history = [];
    workspace.notes = [];
    this.save();
    return `🤖️：Shared memory and notes of workspace "${workspace.name}" cleared`;
  }
}
