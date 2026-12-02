ARG BUILD_FROM
FROM $BUILD_FROM
# Node 20 från Alpine 3.20. Hubben är en enda fil utan beroenden.
RUN apk add --no-cache nodejs
COPY agir-hub.mjs /agir-hub.mjs
CMD ["node", "/agir-hub.mjs"]
