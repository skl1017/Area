ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

module ActiveSupport
  class TestCase
    # No test touches the database yet: do not open a transaction per test.
    self.use_transactional_tests = false
  end
end
