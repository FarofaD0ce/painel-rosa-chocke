FROM node:22-alpine
WORKDIR /app
COPY package.json servidor.js nota.js LICENCA-FONTES.txt LICENCA-jsQR.txt ./
COPY public ./public
RUN mkdir -p /dados && chown 1000:1000 /dados
ENV DADOS=/dados PORTA=3000 NODE_ENV=production
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:3000/saude || exit 1
CMD ["node","servidor.js"]
