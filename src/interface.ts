export interface IConfig {
  openaiApiKey: string;
  openaiOrganizationID?: string;
  chatgptTriggerKeyword: string;
  workspaceDataPath: string;
}

// a single Q&A exchange shared within a team workspace
export interface IWorkspaceExchange {
  member: string;
  question: string;
  answer: string;
  timestamp: string;
}

// a team workspace shared by members (contacts or group chats)
export interface IWorkspace {
  name: string;
  owner: string;
  members: string[];
  notes: string[];
  history: IWorkspaceExchange[];
  createdAt: string;
}
