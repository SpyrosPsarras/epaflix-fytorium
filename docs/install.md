# Install Fytorium

This runs Fytorium, Postgres and photo storage with Docker Compose.

You need:

- A 64-bit Intel or AMD machine with Docker and Compose. There is no ARM image yet, so a Raspberry Pi will not work.
- A domain with HTTPS through a reverse proxy, such as Caddy, Traefik or nginx.
- A login provider that supports OpenID Connect, such as Authentik, Keycloak or Pocket ID. Fytorium has no passwords of its own.

Android app versions after 1.2.0 ask for your server's address when you log in. Version 1.2.0 and older only connect to the author's server. The app can't get notifications from your server, so turn those on in your phone's browser. You can also add the web app to your phone's home screen.

## 1. Create the login

Add an application at your login provider:

- Type: confidential client with a client secret, sent as `client_secret_basic`
- Redirect URL: `https://plants.example.com/auth/callback`, with your own domain
- Scopes: `openid profile email`

Limit it to people you trust. **The first person who logs in becomes the owner.**

## 2. Download and configure

```sh
mkdir fytorium && cd fytorium
curl -fsSLO https://raw.githubusercontent.com/SpyrosPsarras/fytorium/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/SpyrosPsarras/fytorium/main/deploy/.env.example -o .env
chmod 600 .env
```

Fill in `.env`. Each setting is explained there.

## 3. Start

```sh
docker compose up -d --wait
```

Point your reverse proxy at `127.0.0.1:3000`. Block `/metrics` and `/healthz` from the internet, because they need no login. Allow uploads of at least 41 MB. With Caddy:

```
plants.example.com {
	respond /metrics 404
	respond /healthz 404
	reverse_proxy 127.0.0.1:3000
}
```

Open your domain and log in straight away, so that you become the owner. If something fails, run `docker compose logs app`.

## Browser notifications

Make the keys once and put them in `.env` with `VAPID_SUBJECT`. New keys later mean every device must turn notifications on again.

```sh
docker compose exec app node node_modules/web-push/src/cli.js generate-vapid-keys
docker compose up -d --wait
```

## Update

Back up first. Database changes run at startup.

```sh
docker compose pull
docker compose up -d --wait
```

## Back up

Keep both files and a copy of `.env` on another machine.

```sh
docker compose exec -T postgres pg_dump -U fytorium -Fc fytorium > fytorium.dump
docker compose exec -T photos tar -C /data -cz fytorium > photos.tar.gz
```

`docker compose down` keeps your data. `docker compose down --volumes` deletes it.
