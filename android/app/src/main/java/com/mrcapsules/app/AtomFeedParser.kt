package com.mrcapsules.app

import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader

data class FeedCommit(
    val sha: String,
    val title: String,
    val updated: String
)

object AtomFeedParser {

    fun parseLatestCommit(xml: String): FeedCommit? {
        if (xml.isBlank()) return null
        return try {
            val parser = Xml.newPullParser()
            parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
            parser.setInput(StringReader(xml))

            var eventType = parser.eventType
            var insideEntry = false
            var currentTag = ""
            var idText = ""
            var titleText = ""
            var updatedText = ""

            while (eventType != XmlPullParser.END_DOCUMENT) {
                when (eventType) {
                    XmlPullParser.START_TAG -> {
                        val name = parser.name ?: ""
                        if (name == "entry") {
                            insideEntry = true
                            idText = ""
                            titleText = ""
                            updatedText = ""
                        } else if (insideEntry) {
                            currentTag = name
                        }
                    }

                    XmlPullParser.TEXT -> {
                        if (insideEntry) {
                            val text = parser.text ?: ""
                            when (currentTag) {
                                "id" -> idText += text
                                "title" -> titleText += text
                                "updated" -> updatedText += text
                            }
                        }
                    }

                    XmlPullParser.END_TAG -> {
                        val name = parser.name ?: ""
                        if (insideEntry && name == currentTag) {
                            currentTag = ""
                        }
                        if (name == "entry" && insideEntry) {
                            val sha = extractSha(idText.trim())
                            val cleanTitle = titleText
                                .replace(Regex("\\s+"), " ")
                                .trim()
                                .ifEmpty { "Repository updated" }
                            if (sha.isNotBlank()) {
                                return FeedCommit(
                                    sha = sha,
                                    title = cleanTitle,
                                    updated = updatedText.trim()
                                )
                            }
                            insideEntry = false
                        }
                    }
                }
                eventType = parser.next()
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun extractSha(rawId: String): String {
        val marker = "Commit/"
        val idx = rawId.lastIndexOf(marker)
        return if (idx >= 0 && idx + marker.length < rawId.length) {
            rawId.substring(idx + marker.length).trim()
        } else {
            rawId.trim()
        }
    }
}
