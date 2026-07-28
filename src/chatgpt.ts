import { Config } from "./config.js";
import { Message } from "wechaty";
import { ContactInterface, RoomInterface } from "wechaty/impls";
import { Configuration, OpenAIApi } from "openai";
import { TeamTurn, TeamWorkspaceStore } from "./workspace.js";

// ChatGPT error response configuration
const chatgptErrorMessage = "🤖️：AI机器人摆烂了，请稍后再试～";

// ChatGPT model configuration
// please refer to the OpenAI API doc: https://beta.openai.com/docs/api-reference/introduction
const ChatGPTModelConfig = {
  // this model field is required
  model: "text-davinci-003",
  // add your ChatGPT model parameters below
  temperature: 0.3,
  max_tokens: 2000,
};

// message size for a single reply by the bot
const SINGLE_MESSAGE_MAX_SIZE = 500;

// estimated-token budget for the shared team context injected into the prompt
// the model context window is 4097 tokens and max_tokens (2000) is reserved for
// the answer, so prompt + context must stay well below ~2000 tokens — the
// remainder is headroom for the prompt preamble and the current question
const TEAM_CONTEXT_MAX_TOKENS = 1000;

// rough (deliberately conservative) token estimate for budgeting the context:
// CJK and other non-ASCII characters can cost multiple tokens each on this
// model family, ASCII text averages a few characters per token
function estimateTokens(text: string): number {
  let tokens = 0;
  for (const char of text) {
    tokens += (char.codePointAt(0) ?? 0) > 0x7f ? 2 : 1 / 3;
  }
  return Math.ceil(tokens);
}

enum MessageType {
  Unknown = 0,
  Attachment = 1, // Attach(6),
  Audio = 2, // Audio(1), Voice(34)
  Contact = 3, // ShareCard(42)
  ChatHistory = 4, // ChatHistory(19)
  Emoticon = 5, // Sticker: Emoticon(15), Emoticon(47)
  Image = 6, // Img(2), Image(3)
  Text = 7, // Text(1)
  Location = 8, // Location(48)
  MiniProgram = 9, // MiniProgram(33)
  GroupNote = 10, // GroupNote(53)
  Transfer = 11, // Transfers(2000)
  RedEnvelope = 12, // RedEnvelopes(2001)
  Recalled = 13, // Recalled(10002)
  Url = 14, // Url(5)
  Video = 15, // Video(4), Video(43)
  Post = 16, // Moment, Channel, Tweet, etc
}

export class ChatGPTBot {
  botName: string = "";
  chatgptTriggerKeyword = Config.chatgptTriggerKeyword;
  OpenAIConfig: any; // OpenAI API key
  OpenAI: any; // OpenAI API instance
  // shared team workspaces: persistent conversation context per group chat
  teamWorkspaces = new TeamWorkspaceStore(
    Config.teamContextPath,
    Config.teamContextMaxTurns
  );

  // Chatgpt fine-tune for being a chatbot (guided by OpenAI official document)
  applyContext(text: string): string {
    return `You are an artificial intelligence bot from a company called "OpenAI". Your primary tasks are chatting with users and answering their questions.\nIf the user says: ${text}.\nYou will say: `;
  }

  // Chatgpt fine-tune for being a team assistant in a shared group-chat workspace
  // injects the most recent team conversation (within a size budget) as shared context
  applyTeamContext(turns: TeamTurn[], speaker: string, text: string): string {
    // walk backwards from the newest turn until the context budget is used up
    const contextLines: Array<string> = [];
    let contextTokens = 0;
    for (let i = turns.length - 1; i >= 0; i--) {
      const turn = turns[i];
      const line = `${turn.speaker || "A team member"} said: ${
        turn.question
      }\nYou said: ${turn.answer}`;
      const lineTokens = estimateTokens(line);
      if (contextTokens + lineTokens > TEAM_CONTEXT_MAX_TOKENS) {
        break;
      }
      contextLines.unshift(line);
      contextTokens += lineTokens;
    }
    const teamContext =
      contextLines.length > 0
        ? `Here is the team's recent conversation with you:\n${contextLines.join(
            "\n"
          )}\n`
        : "";
    return `You are an artificial intelligence bot from a company called "OpenAI". You are the shared assistant of a team collaborating in a group chat. Your primary tasks are chatting with the team and answering their questions, remembering what the team has discussed with you before.\n${teamContext}Now ${speaker} says: ${text}.\nYou will say: `;
  }

  setBotName(botName: string) {
    this.botName = botName;
  }

  // get trigger keyword in group chat: (@Name <keyword>)
  // in group chat, replace the special character after "@username" to space
  // to prevent cross-platfrom mention issue
  get chatGroupTriggerKeyword(): string {
    return `@${this.botName} ${this.chatgptTriggerKeyword || ""}`;
  }

  // configure API with model API keys and run an initial test
  async startGPTBot() {
    try {
      // OpenAI Account configuration
      this.OpenAIConfig = new Configuration({
        organization: Config.openaiOrganizationID,
        apiKey: Config.openaiApiKey,
      });
      // OpenAI API instance
      this.OpenAI = new OpenAIApi(this.OpenAIConfig);
      // Hint user the trigger keyword in private chat and group chat
      console.log(`🤖️ Chatbot name is: ${this.botName}`);
      console.log(
        `🎯 Trigger keyword in private chat is: ${this.chatgptTriggerKeyword}`
      );
      console.log(
        `🎯 Trigger keyword in group chat is: ${this.chatGroupTriggerKeyword}`
      );
      // Hint user the persisted team workspaces restored from disk
      console.log(
        `💾 Restored ${this.teamWorkspaces.size} team workspace(s) from: ${Config.teamContextPath}`
      );
      // Run an initial test to confirm API works fine
      await this.onChatGPT(this.applyContext("Say Hello World"));
      console.log(`✅ Chatbot starts success, ready to handle message!`);
    } catch (e) {
      console.error(`❌ ${e}`);
    }
  }

  // get clean message by removing reply separater and group mention characters
  cleanMessage(rawText: string, isPrivateChat: boolean = false): string {
    let text = rawText;
    const item = rawText.split("- - - - - - - - - - - - - - -");
    if (item.length > 1) {
      text = item[item.length - 1];
    }
    return text.slice(
      isPrivateChat
        ? this.chatgptTriggerKeyword.length
        : this.chatGroupTriggerKeyword.length
    );
  }

  // check whether ChatGPT bot can be triggered
  triggerGPTMessage(text: string, isPrivateChat: boolean = false): boolean {
    const chatgptTriggerKeyword = this.chatgptTriggerKeyword;
    let triggered = false;
    if (isPrivateChat) {
      triggered = chatgptTriggerKeyword
        ? text.startsWith(chatgptTriggerKeyword)
        : true;
    } else {
      // due to un-unified @ lagging character, ignore it and just match:
      //    1. the "@username" (mention)
      //    2. trigger keyword
      // start with @username
      const textMention = `@${this.botName}`;
      const startsWithMention = text.startsWith(textMention);
      const textWithoutMention = text.slice(textMention.length + 1);
      const followByTriggerKeyword = textWithoutMention.startsWith(
        this.chatgptTriggerKeyword
      );
      triggered = startsWithMention && followByTriggerKeyword;
    }
    if (triggered) {
      console.log(`🎯 Chatbot triggered: ${text}`);
    }
    return triggered;
  }

  // filter out the message that does not need to be processed
  isNonsense(
    talker: ContactInterface,
    messageType: MessageType,
    text: string
  ): boolean {
    return (
      // self-chatting can be used for testing
      talker.self() ||
      messageType != MessageType.Text ||
      talker.name() == "微信团队" ||
      // video or voice reminder
      text.includes("收到一条视频/语音聊天消息，请在手机上查看") ||
      // red pocket reminder
      text.includes("收到红包，请在手机上查看") ||
      // location information
      text.includes("/cgi-bin/mmwebwx-bin/webwxgetpubliclinkimg")
    );
  }

  // send contextualized prompt to ChatGPT with OpenAI API and get answer
  async onChatGPT(inputMessage: string): Promise<string> {
    try {
      // config OpenAI API request body
      const response = await this.OpenAI.createCompletion({
        ...ChatGPTModelConfig,
        prompt: inputMessage,
      });
      // use OpenAI API to get ChatGPT reply message
      const chatgptReplyMessage = response?.data?.choices[0]?.text?.trim();
      console.log("🤖️ Chatbot says: ", chatgptReplyMessage);
      return chatgptReplyMessage;
    } catch (e: any) {
      const errorResponse = e?.response;
      const errorCode = errorResponse?.status;
      const errorStatus = errorResponse?.statusText;
      const errorMessage = errorResponse?.data?.error?.message;
      console.error(`❌ Code ${errorCode}: ${errorStatus}`);
      console.error(`❌ ${errorMessage}`);
      return chatgptErrorMessage;
    }
  }

  // reply with the segmented messages from a single-long message
  async reply(
    talker: RoomInterface | ContactInterface,
    mesasge: string
  ): Promise<void> {
    const messages: Array<string> = [];
    let message = mesasge;
    while (message.length > SINGLE_MESSAGE_MAX_SIZE) {
      messages.push(message.slice(0, SINGLE_MESSAGE_MAX_SIZE));
      message = message.slice(SINGLE_MESSAGE_MAX_SIZE);
    }
    messages.push(message);
    for (const msg of messages) {
      await talker.say(msg);
    }
  }

  // reply to private message
  // private chats stay stateless and never touch any team's shared context
  async onPrivateMessage(talker: ContactInterface, text: string) {
    // get reply from ChatGPT
    const chatgptReplyMessage = await this.onChatGPT(this.applyContext(text));
    // send the ChatGPT reply to chat
    await this.reply(talker, chatgptReplyMessage);
  }

  // reply to group message inside the team workspace of the group chat
  async onGroupMessage(room: RoomInterface, text: string, speaker: string) {
    // each group chat is a team workspace, anchored on its topic
    // (room topic is stable across bot re-logins, unlike the room id);
    // the store disambiguates distinct groups that share the same topic
    const workspaceKey = this.teamWorkspaces.resolveWorkspaceKey(
      room.id,
      await room.topic()
    );
    // get the shared team context recorded so far
    const teamTurns = this.teamWorkspaces.getTurns(workspaceKey);
    // get reply from ChatGPT with the shared team context applied
    const chatgptReplyMessage = await this.onChatGPT(
      this.applyTeamContext(teamTurns, speaker, text)
    );
    // remember this exchange in the team workspace (skip failed replies)
    if (chatgptReplyMessage && chatgptReplyMessage !== chatgptErrorMessage) {
      this.teamWorkspaces.recordExchange(
        workspaceKey,
        speaker,
        text,
        chatgptReplyMessage
      );
    }
    // the whole reply consist of: original text and bot reply
    const wholeReplyMessage = `${text}\n----------\n${chatgptReplyMessage}`;
    await this.reply(room, wholeReplyMessage);
  }

  // receive a message (main entry)
  async onMessage(message: Message) {
    const talker = message.talker();
    const rawText = message.text();
    const room = message.room();
    const messageType = message.type();
    const isPrivateChat = !room;
    // do nothing if the message:
    //    1. is irrelevant (e.g. voice, video, location...), or
    //    2. doesn't trigger bot (e.g. wrong trigger-word)
    if (
      this.isNonsense(talker, messageType, rawText) ||
      !this.triggerGPTMessage(rawText, isPrivateChat)
    ) {
      return;
    }
    // clean the message for ChatGPT input
    const text = this.cleanMessage(rawText, isPrivateChat);
    // reply to private or group chat
    if (isPrivateChat) {
      return await this.onPrivateMessage(talker, text);
    } else {
      return await this.onGroupMessage(room, text, talker.name());
    }
  }

  // handle message for customized task handlers
  async onCustimzedTask(message: Message) {
    // e.g. if a message starts with "麦扣", the bot sends "🤖️：call我做咩啊大佬!"
    const myKeyword = "麦扣";
    if (message.text().includes(myKeyword)) {
      const myTaskContent = `回复所有含有"${myKeyword}"的消息`
      const myReply = "🤖️：call我做咩啊大佬";
      await message.say(myReply);
      console.log(`🎯 Customized task triggered: ${myTaskContent}`);
      console.log(`🤖️ Chatbot says: ${myReply}`);
      return;
    }
  }
}
