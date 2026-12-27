FROM debian:forky-slim@sha256:bb5ddb306e3f22778718ecf5a431d5238d01301ff307429a3f0ca9f3fbd0015c
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg imagemagick nginx-light && rm -rf /var/lib/apt/lists/*
COPY board_codec /usr/local/bin/board_codec
COPY nginx.conf /etc/nginx/nginx.conf
USER 65534:65534
EXPOSE 8080
CMD ["bash", "-ec", "board_codec serve 8912 & nginx -g 'daemon off;' & wait -n"]
