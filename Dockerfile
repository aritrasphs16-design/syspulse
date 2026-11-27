FROM node:24-alpine

WORKDIR /app
COPY package.json ./
COPY src ./src

EXPOSE 8080

# Run against container/host /proc and /sys
CMD ["node", "src/cli.js", "serve", "--host", "0.0.0.0", "--port", "8080"]

