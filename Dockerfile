# syntax = docker/dockerfile:1

ARG NODE_VERSION=24.14.1
FROM node:${NODE_VERSION}-slim AS base

LABEL fly_launch_runtime="Node.js"

WORKDIR /app

ENV NODE_ENV="production"

FROM base AS build

# libtool, autoconf, automake 추가
RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y \
    build-essential \
    libtool \
    autoconf \
    automake \
    node-gyp \
    pkg-config \
    python-is-python3 && \
    rm -rf /var/lib/apt/lists/*

COPY package.json ./
RUN npm install

COPY . .

FROM base

COPY --from=build /app /app

EXPOSE 3000
CMD [ "npm", "run", "start" ]