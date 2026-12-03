# GET /about.json, in the format required by the AREA subject.
# Placeholder: the service list stays empty until the catalog is stored
# (catalog.announced from the Worker).
class AboutController < ApplicationController
  def show
    render json: {
      client: { host: request.remote_ip },
      server: { current_time: Time.now.to_i, services: [] }
    }
  end
end
