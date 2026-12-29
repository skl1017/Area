Rails.application.routes.draw do
  get "/health/live", to: "health#live"
  get "/health/ready", to: "health#ready"

  get "/about.json", to: "about#show", format: false

  scope "/api/v1" do
    get "catalog", to: "catalog#show", format: false
    get "catalog/i18n/:locale", to: "catalog#translations", format: false

    resources :workflows, only: %i[index show create update destroy] do
      collection do
        post :import, format: false
      end
      member do
        post :enable
        post :disable
        post :test
        get :export, format: false
      end
    end
  end

  # Never routed by the gateway: service token of the Worker only.
  namespace :internal do
    get "workflows/:id/versions/:version", to: "workflow_versions#show", format: false, constraints: { version: /[1-9][0-9]*/ }
  end
end
