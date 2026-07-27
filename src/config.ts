import * as dotenv from "dotenv";
dotenv.config();
import fs from "fs";
import { parse } from "yaml";
import { IConfig } from "./interface";

let configFile: any = {};

// get configurations from 'config.yaml' first
if (fs.existsSync("./config.yaml")) {
  const file = fs.readFileSync("./config.yaml", "utf8");
  configFile = parse(file);
}
// if 'config.yaml' not exist, read them from env
else {
  configFile = {
    openaiApiKey: process.env.OPENAI_API_KEY,
    openaiOrganizationID: process.env.OPENAI_ORGANIZATION_KEY,
    chatgptTriggerKeyword: process.env.CHATGPT_TRIGGER_KEYWORD,
    teamWorkplaceRooms: process.env.TEAM_WORKPLACE_ROOMS,
  };
}

// parse team workplace rooms from an array or a comma-separated string
function parseTeamWorkplaceRooms(rooms: any): string[] {
  if (Array.isArray(rooms)) {
    return rooms.map((room) => String(room).trim()).filter((room) => room);
  }
  if (typeof rooms === "string") {
    return rooms.split(",").map((room) => room.trim()).filter((room) => room);
  }
  return [];
}

// warning if no OpenAI API key found
if (configFile.openaiApiKey === undefined) {
  console.error(
    "⚠️ No OPENAI_API_KEY found in env, please export to env or configure in config.yaml"
  );
}

export const Config: IConfig = {
  openaiApiKey: configFile.openaiApiKey,
  openaiOrganizationID: configFile.openaiOrganizationID || "",
  chatgptTriggerKeyword: configFile.chatgptTriggerKeyword || "",
  teamWorkplaceRooms: parseTeamWorkplaceRooms(configFile.teamWorkplaceRooms),
};
