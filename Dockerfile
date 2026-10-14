# RxNorm Explorer: the web app, and the one-shot loader that fills its database.
# The same image runs both; docker-compose.yml picks the command.
#
#   docker build -t rxnorm-explorer .
#
# Node has no npm dependencies here, so there is no install step. psql is needed because the
# app queries Postgres through it; unzip lets the loader stream RRF files out of NLM's zip.
# The data layer comes before the app code, so code changes rebuild without re-downloading.

FROM node:22-alpine3.22

RUN apk add --no-cache postgresql17-client unzip

# Bundled data: NLM's RxNorm Current Prescribable Content, which NLM publishes in the public
# domain with no licence or login. The loader uses it when ./rxnorm holds no zip of your own.
# GitHub Actions passes the newest file name; build locally with another release by:
#   docker build --build-arg RXNORM_PRESCRIBE_FILE=RxNorm_full_prescribe_MMDDYYYY.zip .
# The full release is not bundled: it is under the UMLS licence and may not be redistributed.
ARG RXNORM_PRESCRIBE_FILE=RxNorm_full_prescribe_10052026.zip
RUN set -eu; \
    case "$RXNORM_PRESCRIBE_FILE" in \
      RxNorm_full_prescribe_[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9].zip) ;; \
      *) echo "Unexpected RXNORM_PRESCRIBE_FILE: $RXNORM_PRESCRIBE_FILE" >&2; exit 1 ;; \
    esac; \
    mkdir -p /opt/rxnorm; \
    wget -q -O "/opt/rxnorm/$RXNORM_PRESCRIBE_FILE" "https://download.nlm.nih.gov/rxnorm/$RXNORM_PRESCRIBE_FILE"; \
    unzip -l "/opt/rxnorm/$RXNORM_PRESCRIBE_FILE" rrf/RXNCONSO.RRF rrf/RXNREL.RRF >/dev/null
LABEL org.opencontainers.image.description="RxNorm Explorer with NLM's public-domain RxNorm Current Prescribable Content" \
      gov.nlm.rxnorm.bundled-release="$RXNORM_PRESCRIBE_FILE"

WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY data ./data
COPY docker ./docker

# Inside the container the server must listen on every interface; docker-compose.yml then
# publishes the port on the host's 127.0.0.1 only.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173

USER node
EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4173/api/term-types >/dev/null || exit 1

CMD ["node", "server.js"]
