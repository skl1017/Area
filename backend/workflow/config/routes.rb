Rails.application.routes.draw do
  get "/health/live", to: "health#live"
  get "/health/ready", to: "health#ready"

  get "/about.json", to: "about#show", format: false

  scope "/api/v1" do
    get "catalog", to: "catalog#show", format: false
    get "catalog/i18n/:locale", to: "catalog#translations", format: false

    resources :workflows, only: %i[index show create update destroy] do
      member do
        post :test
      end
    end
  end
end
