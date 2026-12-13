# GET /about.json: answers 200 even before the first catalog (services: []),
# since the deployment waits for it.
class AboutController < ApplicationController
  def show
    render json: AboutDocument.new(CatalogSnapshot.current, host: request.remote_ip)
  end
end
