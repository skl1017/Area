// Package domain holds hook-service types and rules without I/O.
package domain

import "errors"

// ErrInvalidInput marks input that must not be retried on the broker.
var ErrInvalidInput = errors.New("invalid input")

func invalidInput(cause error) error {
	return errors.Join(ErrInvalidInput, cause)
}
