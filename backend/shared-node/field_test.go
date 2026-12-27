package sharednode

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

type allTypes struct {
	Text     string            `json:"text" area:"required,templatable,label=t.text"`
	Link     string            `json:"link" area:"type=url,label=t.link"`
	Mail     string            `json:"mail" area:"type=email,label=t.mail"`
	Count    int               `json:"count" area:"label=t.count"`
	Ratio    float64           `json:"ratio" area:"label=t.ratio"`
	Flag     bool              `json:"flag" area:"label=t.flag"`
	At       time.Time         `json:"at" area:"label=t.at"`
	Audio    File              `json:"audio" area:"label=t.audio"`
	Tags     []string          `json:"tags" area:"label=t.tags"`
	Extra    map[string]string `json:"extra" area:"label=t.extra"`
	Token    string            `json:"token" area:"secret,label=t.token"`
	Repo     string            `json:"repo" area:"options,label=t.repo"`
	Op       string            `json:"op" area:"enum=eq|neq,label=t.op"`
	Slug     string            `json:"slug" area:"pattern=^[a-z]+/[a-z]+$,label=t.slug"`
	Hook     string            `json:"hook" area:"resource=webhook,label=t.hook"`
	Ignored  string            `json:"-"`
	internal string
}

func TestInputsOf(t *testing.T) {
	got, err := InputsOf[allTypes]()
	if err != nil {
		t.Fatal(err)
	}
	want := []Input{
		{Key: "text", Type: TypeString, Required: true, Templatable: true, LabelKey: "t.text"},
		{Key: "link", Type: TypeURL, LabelKey: "t.link"},
		{Key: "mail", Type: TypeEmail, LabelKey: "t.mail"},
		{Key: "count", Type: TypeNumber, LabelKey: "t.count"},
		{Key: "ratio", Type: TypeNumber, LabelKey: "t.ratio"},
		{Key: "flag", Type: TypeBoolean, LabelKey: "t.flag"},
		{Key: "at", Type: TypeDatetime, LabelKey: "t.at"},
		{Key: "audio", Type: TypeFile, LabelKey: "t.audio"},
		{Key: "tags", Type: TypeArray, LabelKey: "t.tags"},
		{Key: "extra", Type: TypeObject, LabelKey: "t.extra"},
		{Key: "token", Type: TypeString, Secret: true, LabelKey: "t.token"},
		{Key: "repo", Type: TypeString, HasOptions: true, LabelKey: "t.repo"},
		{Key: "op", Type: TypeString, LabelKey: "t.op", Options: []Option{
			{Value: "eq", LabelKey: "t.op.eq"}, {Value: "neq", LabelKey: "t.op.neq"},
		}},
		{Key: "slug", Type: TypeString, LabelKey: "t.slug", Pattern: `^[a-z]+/[a-z]+$`},
		{Key: "hook", Type: TypeString, LabelKey: "t.hook", Resource: "webhook"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("inputs:\n got %+v\nwant %+v", got, want)
	}
	_ = allTypes{}.internal // unexported fields are skipped; keep the field used
}

type published struct {
	Number int    `json:"number" area:"label=o.number"`
	URL    string `json:"url" area:"type=url,label=o.url"`
}

func TestOutputsOf(t *testing.T) {
	got, err := OutputsOf[published]()
	if err != nil {
		t.Fatal(err)
	}
	want := []Output{
		{Key: "number", Type: TypeNumber, LabelKey: "o.number"},
		{Key: "url", Type: TypeURL, LabelKey: "o.url"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("outputs:\n got %+v\nwant %+v", got, want)
	}
}

func TestTypeOnOptionalText(t *testing.T) {
	got, err := OutputsOf[struct {
		Avatar *string `json:"avatar" area:"type=url,label=o.avatar"`
	}]()
	if err != nil || len(got) != 1 || got[0].Type != TypeURL {
		t.Fatalf("outputs: %+v %v", got, err)
	}
}

func TestNonStructDeclaresNothing(t *testing.T) {
	in, err := InputsOf[map[string]any]()
	if in != nil || err != nil {
		t.Fatalf("inputs: %v %v", in, err)
	}
	out, err := OutputsOf[map[string]any]()
	if out != nil || err != nil {
		t.Fatalf("outputs: %v %v", out, err)
	}
}

type (
	typo struct {
		A string `json:"a" area:"requird,label=x"`
	}
	noLabel struct {
		A string `json:"a" area:"required"`
	}
	noTag struct {
		A string `json:"a"`
	}
	noKey struct {
		A string `area:"label=x"`
	}
	typeOnNumber struct {
		A int `json:"a" area:"type=url,label=x"`
	}
	unknownType struct {
		A string `json:"a" area:"type=phone,label=x"`
	}
	flagWithValue struct {
		A string `json:"a" area:"required=true,label=x"`
	}
	emptyEnum struct {
		A string `json:"a" area:"enum=a||b,label=x"`
	}
	emptyPattern struct {
		A string `json:"a" area:"pattern=,label=x"`
	}
	emptyResource struct {
		A string `json:"a" area:"resource=,label=x"`
	}
	badPattern struct {
		A string `json:"a" area:"pattern=(,label=x"`
	}
	embedded struct {
		File `json:"file" area:"label=x"`
	}
	inputOnlyOnOutput struct {
		A string `json:"a" area:"required,label=x"`
	}
	outputKeysNotList struct {
		A string `json:"a" area:"outputs,label=x"`
	}
	outputKeysNotStrings struct {
		A []int `json:"a" area:"outputs,label=x"`
	}
	outputKeysTemplatable struct {
		A []string `json:"a" area:"outputs,templatable,label=x"`
	}
	outputKeysOnOutput struct {
		A []string `json:"a" area:"outputs,label=x"`
	}
)

func TestStrictTags(t *testing.T) {
	cases := []struct {
		name string
		fn   func() error
		want string
	}{
		{"unknown option", errOf(InputsOf[typo]), `unknown area option "requird"`},
		{"missing label", errOf(InputsOf[noLabel]), "missing label"},
		{"missing area tag", errOf(InputsOf[noTag]), "missing area tag"},
		{"missing json key", errOf(InputsOf[noKey]), "missing json key"},
		{"type on a number", errOf(InputsOf[typeOnNumber]), "needs a string field"},
		{"unknown type", errOf(InputsOf[unknownType]), `unknown type "phone"`},
		{"flag with a value", errOf(InputsOf[flagWithValue]), "takes no value"},
		{"empty enum value", errOf(InputsOf[emptyEnum]), "empty enum value"},
		{"empty pattern", errOf(InputsOf[emptyPattern]), "empty pattern"},
		{"empty resource", errOf(InputsOf[emptyResource]), "empty resource"},
		{"invalid pattern", errOf(InputsOf[badPattern]), "invalid pattern"},
		{"embedded field", errOf(InputsOf[embedded]), "embedded fields"},
		{"input option on an output", errOf(OutputsOf[inputOnlyOnOutput]), "only valid on an input"},
		{"duplicate json key", duplicateKey, `duplicate json key "title"`},
		{"outputs on a string", errOf(InputsOf[outputKeysNotList]), "outputs needs a list of strings"},
		{"outputs on numbers", errOf(InputsOf[outputKeysNotStrings]), "outputs needs a list of strings"},
		{"outputs templatable", errOf(InputsOf[outputKeysTemplatable]), "outputs cannot be templatable"},
		{"outputs on an output", errOf(OutputsOf[outputKeysOnOutput]), "only valid on an input"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := c.fn()
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("want error containing %q, got %v", c.want, err)
			}
		})
	}
}

// duplicateKey is built at run time: go vet rejects the struct as source.
func duplicateKey() error {
	str := reflect.TypeFor[string]()
	_, err := fieldsOf(reflect.StructOf([]reflect.StructField{
		{Name: "A", Type: str, Tag: `json:"title" area:"label=x"`},
		{Name: "B", Type: str, Tag: `json:"title" area:"label=y"`},
	}))
	return err
}

func errOf[F any](fn func() (F, error)) func() error {
	return func() error { _, err := fn(); return err }
}
