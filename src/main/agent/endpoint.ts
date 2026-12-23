/** Where the running app tells the command-line client how to reach it (inside the App Data folder). */
export const AGENT_DIRECTORY = "agent";
export const AGENT_ENDPOINT_FILE = "endpoint.json";

export interface AgentEndpoint {
  url: string;
  token: string;
}
