# Reproducible multi-stage container build for Clafer Workbench (Clafer 0.6.2).
# Stage 1 builds the pinned external 0.6.2 compiler and solver checkout from src/toolchain/contract.ts.
FROM eclipse-temurin:21-jdk-noble AS toolchain-builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git maven \
  && rm -rf /var/lib/apt/lists/*

# Install Node 24 so scripts/prepare-toolchain.ts reads the exact pin from src/toolchain/contract.ts.
RUN curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
  && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /src/workbench
COPY src/toolchain/contract.ts src/toolchain/contract.ts
COPY scripts/prepare-toolchain.ts scripts/prepare-toolchain.ts

ENV CLAFER_TOOLCHAIN_ROOT=/opt/clafer-toolchain
RUN node scripts/prepare-toolchain.ts

# Stage 2 builds the browser shell and native Java bridges against the prepared toolchain.
FROM eclipse-temurin:21-jdk-noble AS app-builder

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
  && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/*

COPY --from=toolchain-builder /opt/clafer-toolchain /opt/clafer-toolchain

WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts

COPY src src
COPY server server
COPY scripts scripts
COPY examples examples
COPY THIRD_PARTY_NOTICES.md ./

ENV CLAFER_TOOLCHAIN_ROOT=/opt/clafer-toolchain
RUN npm run build && npm prune --omit=dev

# Stage 3: minimal runtime image with Node 24, Java 21, Graphviz and the verified 0.6.2 toolchain.
FROM eclipse-temurin:21-jdk-noble AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git graphviz \
  && rm -rf /var/lib/apt/lists/* \
  && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
  && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/* \
  && useradd --create-home --shell /usr/sbin/nologin workbench

COPY --from=toolchain-builder /opt/clafer-toolchain /opt/clafer-toolchain
COPY --from=app-builder /app/package.json /app/package.json
COPY --from=app-builder /app/node_modules /app/node_modules
COPY --from=app-builder /app/dist /app/dist
COPY --from=app-builder /app/src /app/src
COPY --from=app-builder /app/server /app/server
COPY --from=app-builder /app/examples /app/examples
COPY --from=app-builder /app/THIRD_PARTY_NOTICES.md /app/THIRD_PARTY_NOTICES.md

# The immutable checkout is owned by root; trust only this repository for the
# non-root startup revision/cleanliness checks, including with a read-only root.
RUN git config --system --add safe.directory /opt/clafer-toolchain

WORKDIR /app
USER workbench

ENV CLAFER_TOOLCHAIN_ROOT=/opt/clafer-toolchain \
    WORKBENCH_HOST=0.0.0.0 \
    WORKBENCH_PORT=4173 \
    WORKBENCH_BASE_PATH=""

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e 'const raw=(process.env.WORKBENCH_BASE_PATH||"").trim().replace(/\/+$/,"");const p=raw&&!raw.startsWith("/")?"/"+raw:raw;fetch(`http://127.0.0.1:${process.env.WORKBENCH_PORT||4173}${p}/api/health`).then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))'

CMD ["node", "server/main.ts"]
