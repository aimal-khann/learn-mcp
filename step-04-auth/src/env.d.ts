declare module "*.sql?raw" {
  const content: string;
  export default content;
}

interface Env {
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL?: string;
}

