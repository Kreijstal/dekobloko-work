# Hosting the FunOrb gateway for GeoBlox

The browser site and the gateway run separately. Use one persistent Linux host
with systemd, Node.js 22.12 or later at `/usr/bin/node`, and an HTTPS hostname.
All players must reach the same process because the match queues and simulation
workers live in memory. Restarting the process ends active games.

## Files on the host

Place these directories under `/opt/funorb`. The service runs as a dynamic
user and needs read access to these files outside any home directory.

- `dekobloko-work/` contains the server and launcher from the same commit.
- `public/` contains GeoBlox's `game-catalog.json` and the matching signed
  assets, including `game-assets/` and `jvm-assets/`. Copy the actual data.
  A Git checkout alone omits ignored binary files.
- `java-tools/` contains the JavaScript JVM and Java frontend.
- `gamepacks/kickabout.jar` is the separately supplied Kickabout gamepack.
  Startup checks its digest and loads the simulation before accepting players.

Install dependencies and generate the JRE index as the checkout owner.

```sh
cd /opt/funorb
npm --prefix dekobloko-work/apps/server-js ci
npm --prefix dekobloko-work/apps/server-js/online ci
npm --prefix java-tools ci
(cd java-tools && node scripts/generate-jre-index.js)
```

## Run the service

The default browser origin is `https://geoblox.elektrischrainbow.chatgpt.site`.
To use a different launcher, set `FUNORB_ORIGIN` to its exact origin without a
trailing slash in `/etc/funorb-gateway.env`. The file can also set
`KICKABOUT_MAX_MATCHES`, which defaults to two concurrent matches.

```sh
cd /opt/funorb/dekobloko-work/apps/server-js/online/deploy
sudo install -m 0644 funorb-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now funorb-gateway.service
sudo systemctl status funorb-gateway.service
```

The service creates its login key on first use and saves it alongside the
account and rating data under `/var/lib/funorb-gateway`. Keep that directory
private and back it up between upgrades. Accounts are created on first login.
Use game-specific passwords. Review the legacy login protocol and registration
policy before opening the service to visitors.

## Connect the launcher

Point the gateway hostname at this host. Terminate HTTPS at a reverse proxy
that preserves the browser Origin and WebSocket upgrades. For example, with
Caddy, replace the example hostname in this site block with your own.

```caddyfile
games.example.org {
    reverse_proxy 127.0.0.1:8081
}
```

Check the service from the deployment directory. Use the same browser origin
as the service. Run the second check with the actual public gateway hostname.

```sh
origin=https://geoblox.elektrischrainbow.chatgpt.site
node verify.mjs http://127.0.0.1:8081 "$origin" /opt/funorb/public
node verify.mjs https://games.example.org "$origin" /opt/funorb/public
```

The checks read the public game configuration and compare the JS5 master
index received over each binary WebSocket with the corresponding local file.
They do not register accounts or play matches.

Set the GeoBlox Site's `FUNORB_ONLINE_SERVER_URL` to the verified HTTPS origin.
Check that `/api/funorb-online` on the Site returns that origin as `serverUrl`.
Open `/?game=kickabout&mode=online` in two separate browser profiles and
choose Play Rated Game. Clear the variable to hide the online selector if
the gateway goes offline.
