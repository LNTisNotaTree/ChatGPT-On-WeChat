export interface IConfig {
  openaiApiKey: string;
  openaiOrganizationID?: string;
  chatgptTriggerKeyword: string;
  teamContextPath: string;
  teamContextMaxTurns: number;
}
