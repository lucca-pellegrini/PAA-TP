FROM docker.io/library/archlinux:latest

# Install only mise
RUN pacman -Syu --noconfirm --needed mise && pacman -Scc --noconfirm

WORKDIR /work
ENV MISE_TRUSTED_CONFIG_PATHS=/work