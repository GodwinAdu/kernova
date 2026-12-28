import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { remarkPackageManagers } from './src/plugins/package-managers.mjs';

export default defineConfig({
  // The docs' address: canonical links and the sitemap use it
  site: 'https://docs-app.kernova.site',
  // Commands written for npm also get pnpm, Yarn and Bun versions
  markdown: { remarkPlugins: [remarkPackageManagers] },
  redirects: {
    '/framework/contributing/': '/community/contribution-guide/',
  },
  integrations: [
    starlight({
      title: 'Kernova',
      description: 'The Intelligent Systems Runtime',
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/GodwinAdu/kernova' },
      ],
      editLink: {
        baseUrl: 'https://github.com/GodwinAdu/kernova/edit/main/website/',
      },
      customCss: ['./src/styles/custom.css'],
      // The version pill beside the title, and the package-manager pill in the header
      components: {
        Hero: './src/components/Hero.astro',
        SiteTitle: './src/components/SiteTitle.astro',
        SocialIcons: './src/components/SocialIcons.astro',
      },
      head: [
        {
          // The reader's package manager, set before the page paints (src/package-manager-choice.ts)
          tag: 'script',
          content:
            "try{var p=localStorage.getItem('kernova-pm');document.documentElement.dataset.pm=['npm','pnpm','yarn','bun'].includes(p)?p:'npm'}catch(e){document.documentElement.dataset.pm='npm'}",
        },
      ],
      sidebar: [
        { label: 'Getting Started', items: [{ autogenerate: { directory: 'getting-started' } }] },
        { label: 'Core Concepts', items: [{ autogenerate: { directory: 'concepts' } }] },
        {
          label: 'Framework',
          items: [
            { label: 'Introduction', slug: 'framework/introduction' },
            { label: 'Create a Project', slug: 'framework/create-project' },
            { label: 'Defining Agents', slug: 'framework/agents' },
            { label: 'Custom Tools', slug: 'framework/tools' },
            { label: 'Memory System', slug: 'framework/memory' },
            { label: 'React Hooks', slug: 'framework/react-hooks' },
            { label: 'Middleware', slug: 'framework/middleware' },
            { label: 'Multi-Agent', slug: 'framework/multi-agent' },
            { label: 'Teams & Delegation', slug: 'framework/teams' },
            { label: 'Agent Loops', slug: 'framework/agent-loops' },
            { label: 'Agent Protocol (KAP)', slug: 'framework/agent-protocol' },
            { label: 'Skills', slug: 'framework/skills' },
            { label: 'MCP Integration', slug: 'framework/mcp-integration' },
            { label: 'Durable Execution', slug: 'framework/durable-execution' },
            { label: 'Human-in-the-Loop', slug: 'framework/human-in-the-loop' },
            { label: 'Authentication', slug: 'framework/authentication' },
            { label: 'Environment Variables', slug: 'framework/environment-variables' },
            { label: 'Deploy to Cloud', slug: 'framework/deploy' },
            { label: 'Self-Hosting', slug: 'framework/self-hosting' },
            { label: 'CLI Reference', slug: 'framework/cli-reference' },
            { label: 'Config Reference', slug: 'framework/config-reference' },
            { label: 'Troubleshooting', slug: 'framework/troubleshooting' },
            { label: 'Cloud Dashboard', slug: 'framework/cloud-dashboard' },
            { label: 'Migration Guide', slug: 'framework/migration' },
          ],
        },
        {
          label: 'Tutorial: Build a Support Bot',
          items: [
            { label: '1. Project Setup', slug: 'framework/tutorial/01-setup' },
            { label: '2. Define Your Agent', slug: 'framework/tutorial/02-agent' },
            { label: '3. Build Custom Tools', slug: 'framework/tutorial/03-tools' },
            { label: '4. Build the Chat UI', slug: 'framework/tutorial/04-frontend' },
            { label: '5. Add Memory', slug: 'framework/tutorial/05-memory' },
            { label: '6. Deploy to Production', slug: 'framework/tutorial/06-deploy' },
          ],
        },
        {
          label: 'Tutorial: Personal Assistant',
          items: [
            { label: '1. Introduction', slug: 'framework/tutorials/assistant/01-intro' },
            { label: '2. Create Project', slug: 'framework/tutorials/assistant/02-create-project' },
            { label: '3. Personality & Prompts', slug: 'framework/tutorials/assistant/03-personality' },
            { label: '4. Add Memory', slug: 'framework/tutorials/assistant/04-memory' },
            { label: '5. Chat UI', slug: 'framework/tutorials/assistant/05-chat-ui' },
            { label: '6. Deploy', slug: 'framework/tutorials/assistant/06-deploy' },
          ],
        },
        {
          label: 'Tutorial: Research Pipeline',
          items: [
            { label: '1. Introduction', slug: 'framework/tutorials/pipeline/01-intro' },
            { label: '2. Project Setup', slug: 'framework/tutorials/pipeline/02-setup' },
            { label: '3. Researcher Agent', slug: 'framework/tutorials/pipeline/03-researcher' },
            { label: '4. Analyzer Agent', slug: 'framework/tutorials/pipeline/04-analyzer' },
            { label: '5. Writer Agent', slug: 'framework/tutorials/pipeline/05-writer' },
            { label: '6. Router & Orchestration', slug: 'framework/tutorials/pipeline/06-router' },
            { label: '7. Deploy', slug: 'framework/tutorials/pipeline/07-deploy' },
          ],
        },
        {
          label: 'Tutorial: DevOps Agent',
          items: [
            { label: '1. Introduction', slug: 'framework/tutorials/devops/01-intro' },
            { label: '2. Project Setup', slug: 'framework/tutorials/devops/02-setup' },
            { label: '3. Define the Agent', slug: 'framework/tutorials/devops/03-agent' },
            { label: '4. Build the Tools', slug: 'framework/tutorials/devops/04-tools' },
            { label: '5. Triggers & Channels', slug: 'framework/tutorials/devops/05-triggers' },
            { label: '6. Durable Workflows', slug: 'framework/tutorials/devops/06-workflow' },
            { label: '7. Deploy to Production', slug: 'framework/tutorials/devops/07-deploy' },
          ],
        },
        {
          label: 'Tutorial: Multi-Agent Team',
          items: [
            { label: '1. Introduction', slug: 'framework/tutorials/teams/01-intro' },
            { label: '2. Project Setup', slug: 'framework/tutorials/teams/02-setup' },
            { label: '3. Define the Agents', slug: 'framework/tutorials/teams/03-agents' },
            { label: '4. Define the Team', slug: 'framework/tutorials/teams/04-team' },
            { label: '5. Build the Chat UI', slug: 'framework/tutorials/teams/05-frontend' },
            { label: '6. Deploy & Next Steps', slug: 'framework/tutorials/teams/06-deploy' },
          ],
        },
        {
          label: 'Tutorial: Build Aura (Personal AI)',
          items: [
            { label: '1. Introduction & Setup', slug: 'framework/tutorials/aura/01-intro' },
            { label: '2. The Lead Agent', slug: 'framework/tutorials/aura/02-lead-agent' },
            { label: '3. Memory & Persistence', slug: 'framework/tutorials/aura/03-memory' },
            { label: '4. Core Tools', slug: 'framework/tutorials/aura/04-core-tools' },
            { label: '5. External Integrations', slug: 'framework/tutorials/aura/05-integrations' },
            { label: '6. Specialist Agents', slug: 'framework/tutorials/aura/06-specialists' },
            { label: '7. Team & Delegation', slug: 'framework/tutorials/aura/07-team-delegation' },
            { label: '8. Agent Loops', slug: 'framework/tutorials/aura/08-agent-loop' },
            { label: '9. Autonomous Triggers', slug: 'framework/tutorials/aura/09-triggers' },
            { label: '10. Chat UI & Deployment', slug: 'framework/tutorials/aura/10-frontend-deploy' },
            { label: '11. Advanced Intelligence', slug: 'framework/tutorials/aura/11-intelligence' },
            { label: '12. Temporal & Adaptive AI', slug: 'framework/tutorials/aura/12-temporal-adaptive' },
          ],
        },
        {
          label: 'Guides',
          items: [

            { label: 'Model Providers', slug: 'guides/providers' },
            { label: 'Free Models in Your Tools', slug: 'guides/free-models-in-your-tools' },
            { label: 'Streaming', slug: 'guides/streaming' },
            { label: 'Mobile Apps (Expo)', slug: 'guides/expo' },
            { label: 'Building Agents', slug: 'guides/agents' },
            { label: 'Auth Profiles', slug: 'guides/auth-profiles' },
            { label: 'Background Loops', slug: 'guides/background-loops' },
            { label: 'Built-in Tools', slug: 'guides/built-in-tools' },
            { label: 'Channels', slug: 'guides/channels' },
            { label: 'Context & Memory', slug: 'guides/context-memory' },
            { label: 'Daemon Mode', slug: 'guides/daemon' },
            { label: 'Events & EventBus', slug: 'guides/events' },
            { label: 'API Gateway', slug: 'guides/gateway-api' },
            { label: 'Identity & Security', slug: 'guides/identity-security' },
            { label: 'Planning, Reflection & RAG', slug: 'guides/planning-reflection-rag' },
            { label: 'Scheduler, Queue & Triggers', slug: 'guides/scheduler-queue-triggers' },
            { label: 'Multi-Agent', slug: 'guides/multi-agent' },
            { label: 'Budgets & Costs', slug: 'guides/budgets' },
            { label: 'Configuration', slug: 'guides/config-manager' },
            { label: 'Autonomy Modules', slug: 'guides/autonomy' },
            { label: 'Intelligence Modules', slug: 'guides/intelligence' },
            { label: 'Advanced Platform', slug: 'guides/advanced-platform' },
            { label: 'Gateway & Deployment', slug: 'guides/gateway' },
            { label: 'Security & Operations', slug: 'guides/security' },
            { label: 'Testing Agents', slug: 'guides/testing' },
            { label: 'Studio UI', slug: 'guides/studio' },
            { label: 'Deployment', slug: 'guides/deployment' },
          ],
        },
        { label: 'API Reference', items: [{ autogenerate: { directory: 'api' } }] },
        {
          label: 'Examples',
          items: [
            { label: 'Customer Support Bot', slug: 'examples/customer-support-bot' },
            { label: 'DevOps Automation', slug: 'examples/devops-automation' },
            { label: 'Research Assistant', slug: 'examples/research-assistant' },
            { label: 'Content Pipeline', slug: 'examples/multi-agent-pipeline' },
            { label: 'Using @kernova/core', slug: 'examples/core-direct' },
            { label: 'CLI Workflow', slug: 'examples/cli-workflow' },
          ],
        },
        { label: 'Protocol', items: [{ autogenerate: { directory: 'protocol' } }] },
        {
          label: 'Versions',
          items: [
            { label: 'Versions and Support', slug: 'versions' },
            { label: "What's New in 2.8", slug: 'versions/whats-new-2-8' },
            { label: "What's New in 2.7", slug: 'versions/whats-new-2-7' },
            { label: "What's New in 2.6", slug: 'versions/whats-new-2-6' },
            { label: "What's New in 2.5", slug: 'versions/whats-new-2-5' },
            { label: 'Upgrading', slug: 'versions/upgrading' },
            { label: 'Changelog', slug: 'versions/changelog' },
          ],
        },
        {
          label: 'Community',
          items: [
            { label: 'Community', slug: 'community' },
            { label: 'Contribution Guide', slug: 'community/contribution-guide' },
            { label: 'Docs Contribution Guide', slug: 'community/docs-contribution-guide' },
            { label: 'Code of Conduct', slug: 'community/code-of-conduct' },
            { label: 'Governance', slug: 'community/governance' },
          ],
        },
      ],
    }),
  ],
});
