Rails.application.routes.draw do
  get "/health/live", to: "health#live"
  get "/health/ready", to: "health#ready"

  get "/about.json", to: "about#show", format: false

  scope "/api/v1" do
    resources :workflows, only: %i[index show create update destroy] do
      member do
        post :enable
        post :disable
        post :test
      end
    end
  end
end
