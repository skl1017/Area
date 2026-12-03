Rails.application.routes.draw do
  get "/health/live", to: "health#live"
  get "/health/ready", to: "health#ready"

  get "/about.json", to: "about#show", format: false
end
