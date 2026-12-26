FROM node:24-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts
COPY data ./data
COPY tsconfig.json tsconfig.base.json ./
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @twiggy/web build
ENV NODE_ENV=production
ENV SERVE_WEB=true
EXPOSE 3000
CMD ["pnpm", "--filter", "@twiggy/api", "start"]
