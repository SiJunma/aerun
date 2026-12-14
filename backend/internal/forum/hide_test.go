package forum

import (
	"reflect"
	"testing"
)

func TestRedactHides_AddressedAndThresholds(t *testing.T) {
	post := `public [hide=@u1,@u2 nick="Alice, Bob"]secret for two[/hide] mid [hide=10]ten posts[/hide] end [hide]mod only[/hide]`

	// Guest sees none of the hidden blocks.
	guest := RedactHides(post, "", "author1", 0, false)
	wantGuest := `public [hide_secured=@u1,@u2 nick="Alice, Bob"][/hide_secured] mid [hide_secured=10][/hide_secured] end [hide_secured][/hide_secured]`
	if guest != wantGuest {
		t.Fatalf("guest redaction mismatch:\ngot:  %s\nwant: %s", guest, wantGuest)
	}

	// Second addressee u2 sees only the addressed hide (has 5 posts < 10).
	u2 := RedactHides(post, "u2", "author1", 5, false)
	wantU2 := `public [hide=@u1,@u2 nick="Alice, Bob"]secret for two[/hide] mid [hide_secured=10][/hide_secured] end [hide_secured][/hide_secured]`
	if u2 != wantU2 {
		t.Fatalf("u2 redaction mismatch:\ngot:  %s\nwant: %s", u2, wantU2)
	}

	// User with 12 posts (not addressee) sees only the post-count block.
	veteran := RedactHides(post, "u3", "author1", 12, false)
	wantVeteran := `public [hide_secured=@u1,@u2 nick="Alice, Bob"][/hide_secured] mid [hide=10]ten posts[/hide] end [hide_secured][/hide_secured]`
	if veteran != wantVeteran {
		t.Fatalf("veteran redaction mismatch:\ngot:  %s\nwant: %s", veteran, wantVeteran)
	}

	// Author sees everything.
	if got := RedactHides(post, "author1", "author1", 0, false); got != post {
		t.Fatalf("author should see unredacted post, got %s", got)
	}

	// Moderator with bypass_hide_tags sees everything.
	if got := RedactHides(post, "mod1", "author1", 0, true); got != post {
		t.Fatalf("bypass reader should see unredacted post, got %s", got)
	}
}

func TestRedactHides_HideSecuredAndUnclosedAndCode(t *testing.T) {
	// Raw [hide_secured] body is always stripped.
	rawSecured := `before [hide_secured=5]leaked[/hide_secured] after`
	if got := RedactHides(rawSecured, "u1", "author1", 100, false); got != `before [hide_secured=5][/hide_secured] after` {
		t.Fatalf("hide_secured leaked body: %s", got)
	}

	// Unclosed [hide] tag redacts to EOF.
	unclosed := `open [hide=@u1]never closed secret`
	if got := RedactHides(unclosed, "u2", "author1", 0, false); got != `open [hide_secured=@u1][/hide_secured]` {
		t.Fatalf("unclosed hide leaked: %s", got)
	}

	// [hide] inside [code] is literal example text, not redacted.
	codeSample := `[code][hide=10]example[/hide][/code]`
	if got := RedactHides(codeSample, "", "author1", 0, false); got != codeSample {
		t.Fatalf("code example should not be redacted, got %s", got)
	}
}

func TestExtractHideAddresseeUIDs(t *testing.T) {
	body := `hi [hide=@u1,@u2 nick="A, B"]x[/hide] [code][hide=@ignored]y[/hide][/code] [hide=@u2, @u3]z[/hide] [hide=10]n[/hide]`
	got := ExtractHideAddresseeUIDs(body)
	want := []string{"u1", "u2", "u3"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ExtractHideAddresseeUIDs = %#v, want %#v", got, want)
	}
}
