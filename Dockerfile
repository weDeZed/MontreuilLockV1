# Image Docker du site Montreuil Lock, utilisable telle quelle comme image de serveur Pterodactyl.
#
# Pterodactyl (Wings) monte le disque du serveur sur /home/container et lance le conteneur avec un
# utilisateur non root et la variable SERVER_PORT. Le code est donc rangé dans /app (sinon le disque
# le masquerait) et la base de données reste sur le disque du serveur : /home/container/data.
#
# Hors Pterodactyl :
#   docker build -t montreuil-lock .
#   docker run -p 3000:3000 -v montreuil-data:/home/container/data montreuil-lock
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    TZ=Europe/Paris \
    DATA_DIR=/home/container/data

WORKDIR /app
# Dépendances d'abord : cette couche est réutilisée tant que package*.json ne change pas.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .

# Dossier de données accessible à n'importe quel utilisateur (Wings impose le sien).
RUN mkdir -p /home/container/data && chmod -R 777 /home/container
WORKDIR /home/container
USER node

# Pas de PORT ici : le site écoute PORT, sinon SERVER_PORT (Pterodactyl), sinon 3000.
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "/app/server.js"]
