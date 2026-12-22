# The job runner image: one queued job per container (npm run factory -- worker).
# Build from the repository root: docker build -t ai-factory-runner -f docker/runner/Dockerfile .
# No credentials are baked in: the worker passes CLAUDE_CODE_OAUTH_TOKEN (or ANTHROPIC_API_KEY) and GH_TOKEN at run time.
FROM node:22-bookworm-slim

# git, gh (GitHub's apt repository) and certificates.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git gnupg \
  && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli.gpg \
  && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends gh \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code && npm cache clean --force

# The factory: the bundled CLI, its config, the roles, hooks and plugin. Owned by root: the job (user node) cannot
# change its own guards.
COPY package.json /opt/factory/package.json
COPY .claude /opt/factory/.claude
COPY .claude-plugin /opt/factory/.claude-plugin
COPY plugin /opt/factory/plugin
COPY factory /opt/factory/factory
COPY docker/runner/factory-job.sh /usr/local/bin/factory-job
RUN chmod 755 /usr/local/bin/factory-job && mkdir /work && chown node:node /work

USER node
# The owner's skills, as the GitHub job installs them.
RUN claude plugin marketplace add FarukValjevac/agent-skills \
  && for p in engineering-standards github-story-to-merge agents-md-from-codebase; do \
    claude plugin install "$p@faruk-agent-skills"; \
  done
WORKDIR /work
ENTRYPOINT []
CMD ["factory-job"]
