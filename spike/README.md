Took 10 min to search, first built a webserver without any framework, then found out about gin.

install golang: https://go.dev/doc/install


Gin is a go framework used in web applications, it's used by importing `github.com/gin-gonic/gin`

to run it,

```bash
cd spike && go run main.go
```

The server is running on port 8080 by default, exposing `GET /ping` route

More infos: https://gin-gonic.com/en/docs/quickstart/
