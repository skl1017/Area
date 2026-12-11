package sharednode

// File is how non-text data (image, audio, attachment) travels between nodes:
// a reference to a stored object, never the bytes themselves. A field of this
// type is declared as "file" in the catalog.
type File struct {
	// Ref locates the stored object; it is opaque to nodes that only pass it on.
	Ref      string `json:"ref"`
	MimeType string `json:"mimeType"`
	// Size is in bytes.
	Size int64 `json:"size"`
}
