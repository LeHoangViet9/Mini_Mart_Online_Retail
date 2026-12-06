FROM fluent/fluentd:v1.19.4-2.2

USER root
# Keep the Ruby client on Elasticsearch 8.x. Fluentd plugin 6.0.0 can resolve
# the 9.x Ruby client, which emits compatible-with=9 headers rejected by ES 8.
RUN gem install elasticsearch --no-document --version 8.19.3 \
    && gem install fluent-plugin-elasticsearch --no-document --version 5.4.4
USER fluent

COPY fluent.conf /fluentd/etc/fluent.conf
ENV FLUENTD_CONF=fluent.conf
