# Container recipe of the Imagery Pipeline (ghostlink-admin-maps Req 26.21).
# `npm run map:imagery -- --docker` builds this image and runs every pipeline command inside it, so the build does
# not depend on the GDAL, Python or pmtiles of the PC.
#
# Pinned versions, looked up on 2026-11-27. They match the "Pinned versions" table of docs/basemap.md:
#   GDAL image   ghcr.io/osgeo/gdal:ubuntu-small-3.13.3   (official OSGeo image; tag list read from the ghcr.io registry)
#   go-pmtiles   1.31.2                                   (GitHub release v1.31.2, SHA-256 checked below)
#   pystac-client 0.9.1, rasterio 1.5.2, numpy 2.5.5      (scripts/imagery/requirements.txt, from PyPI)
#
# Build context is this folder:  docker build -t ghostlink-imagery scripts/imagery
# The repository is mounted at /work when the container runs, so the scripts are not copied into the image.
FROM ghcr.io/osgeo/gdal:ubuntu-small-3.13.3

ARG PMTILES_VERSION=1.31.2
ARG PMTILES_SHA256_LINUX_X86_64=3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f
ARG PMTILES_SHA256_LINUX_ARM64=f8bd47e7ea866863489cad588fbaf2f31f42e5821f7a03f009b3769f05801cb1

ENV DEBIAN_FRONTEND=noninteractive \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

# Python venv for the pinned packages. rasterio ships its own GDAL build in its wheel, so the venv does not use the
# system GDAL Python bindings. The GDAL command line tools (gdalwarp, gdal_translate, gdaladdo) come from the image.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r /tmp/requirements.txt
ENV PATH="/opt/venv/bin:${PATH}"

RUN set -eu; \
    arch="$(uname -m)"; \
    case "$arch" in \
      x86_64)  asset="go-pmtiles_${PMTILES_VERSION}_Linux_x86_64.tar.gz"; sha="$PMTILES_SHA256_LINUX_X86_64" ;; \
      aarch64) asset="go-pmtiles_${PMTILES_VERSION}_Linux_arm64.tar.gz";  sha="$PMTILES_SHA256_LINUX_ARM64" ;; \
      *) echo "Unsupported architecture $arch" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/pmtiles.tar.gz "https://github.com/protomaps/go-pmtiles/releases/download/v${PMTILES_VERSION}/${asset}"; \
    echo "${sha}  /tmp/pmtiles.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/pmtiles.tar.gz -C /usr/local/bin pmtiles; \
    rm /tmp/pmtiles.tar.gz; \
    pmtiles version

WORKDIR /work
