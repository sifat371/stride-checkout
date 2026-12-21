FROM node:24-alpine
WORKDIR /app
COPY server.mjs storage.mjs catalog.mjs ./
COPY public/ ./public/
RUN chmod -R a+rX /app && mkdir /data && chown node:node /data
ENV DB_FILE=/data/stride.sqlite
USER node
EXPOSE 3000
CMD ["node","server.mjs"]
