package com.yermie.nimue.data

import kotlinx.serialization.json.Json

val NimueJson: Json = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = false
    isLenient = true
    coerceInputValues = true
}
