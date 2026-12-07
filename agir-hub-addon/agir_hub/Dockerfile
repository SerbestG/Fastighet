ARG BUILD_FROM
FROM $BUILD_FROM
# Node 20 från Alpine 3.20. Hubben är en enda fil utan beroenden.
RUN apk add --no-cache nodejs
COPY agir-hub.mjs /agir-hub.mjs
# Tillägget är produktionsversionen: hubben har ingen inbyggd standardadress, så den sätts här.
ENV AGIR_CLOUD=https://owbfmtzlcbezfhpheyje.supabase.co/functions/v1
CMD ["node", "/agir-hub.mjs"]
