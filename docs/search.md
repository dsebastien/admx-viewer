---
title: Search
nav_order: 4
---

# Search

Search runs across all policies in the currently selected template.

## Free Text

Type plain text to search across:

- Policy display names
- Descriptions
- Registry paths and value names
- Category labels
- Supported-on text
- OMA-URI output

## Supported Filters

| Filter         | Matches |
| -------------- | ------- |
| `name:`        | Policy display name |
| `desc:`        | Description or explain text |
| `key:`         | Registry path |
| `value:`       | Registry value name or element name |
| `class:`       | `machine` or `user` |
| `type:`        | Registry value type |
| `cat:`         | Category path |
| `source:`      | ADMX source file |
| `supported:`   | Supported-on text |
| `oma:`         | Generated OMA-URI |
| `has:elements` | Policies with editable ADMX elements |

Use quoted phrases for exact matches.

## Examples

- `extensions`
- `name:update`
- `class:machine cat:telemetry`
- `oma:vscode~policy`
- `"extension gallery"`
- `name:allowedextensions has:elements`

## Search Behavior

- Search ignores case
- Search spans the whole selected template, not just the current category
- Policies that apply to both scopes can appear once for `Machine` and once for `User` in search results
