# The gateway configuration is baked into the image instead of bind-mounted:
# Dokploy re-clones the repository on each deployment, which left the running
# gateway with an empty /etc/traefik. A config change now rebuilds the image
# and recreates the container.
FROM traefik:v3.8
COPY traefik.yml dynamic.yml /etc/traefik/
