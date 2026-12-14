FROM swaggerapi/swagger-ui:v5.36.0
COPY doc/api/v0/*.openapi.yaml /usr/share/nginx/html/specs/
ENV BASE_URL=/doc \
    URLS='[{"url":"/doc/specs/auth.openapi.yaml","name":"auth"},{"url":"/doc/specs/connector.openapi.yaml","name":"connector"},{"url":"/doc/specs/workflow.openapi.yaml","name":"workflow"},{"url":"/doc/specs/run.openapi.yaml","name":"run"}]'
