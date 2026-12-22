package com.yermie.nimue.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.yermie.nimue.data.local.ClarificationEntity
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.launch

@Composable
fun ClarifyScreen(
    syncTick: Int,
    onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()
    val items by repo.observeClarifications().collectAsState(initial = emptyList())
    val categories by repo.observeCategories().collectAsState(initial = emptyList())

    var newText by remember { mutableStateOf("") }
    var promoting by remember { mutableStateOf<ClarificationEntity?>(null) }

    val pending = items.filter { it.status == "pending" }
    val resolved = items.filter { it.status != "pending" }

    Column(
        Modifier.fillMaxSize().padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SectionCard(title = "Clarify") {
            Text(
                "Short phrases saved for your next conversation. Also called Inbox or Triage.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = newText,
                    onValueChange = { newText = it },
                    placeholder = { Text("Jot a vague phrase…") },
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                )
                Button(
                    modifier = Modifier.height(56.dp),
                    enabled = newText.isNotBlank(),
                    onClick = {
                        val text = newText.trim()
                        newText = ""
                        scope.launch {
                            try {
                                repo.addClarification(text)
                                onMessage("Saved to Clarify.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not save")
                            }
                        }
                    },
                ) { Text("Add") }
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (pending.isEmpty()) {
                item {
                    Text(
                        "Nothing to clarify. Capture a vague phrase and Nimue will bring it up later.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(16.dp),
                    )
                }
            }
            items(pending, key = { it.id }) { item ->
                Card(
                    modifier = Modifier.fillMaxWidth(),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(item.rawText, style = MaterialTheme.typography.bodyLarge)
                        if (!item.aiNotes.isNullOrBlank()) {
                            Text(
                                "Nimue's note: ${item.aiNotes}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Button(
                                modifier = Modifier.weight(1f).height(44.dp),
                                onClick = { promoting = item },
                            ) { Text("Promote to task") }
                            OutlinedButton(
                                modifier = Modifier.weight(1f).height(44.dp),
                                onClick = {
                                    scope.launch {
                                        try {
                                            repo.dismissClarification(item.id)
                                            onMessage("Dismissed.")
                                        } catch (err: Exception) {
                                            onMessage(err.message ?: "Could not dismiss")
                                        }
                                    }
                                },
                            ) { Text("Dismiss") }
                        }
                    }
                }
            }
            if (resolved.isNotEmpty()) {
                item {
                    Text(
                        "Resolved",
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
                items(resolved, key = { it.id }) { item ->
                    Card(
                        modifier = Modifier.fillMaxWidth(),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Text(item.rawText, style = MaterialTheme.typography.bodyMedium)
                            Text(
                                if (item.status == "promoted") "Promoted to a task" else "Dismissed",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }

    val item = promoting
    if (item != null) {
        var title by remember(item.id) { mutableStateOf(item.rawText) }
        var categoryId by remember(item.id) { mutableStateOf<String?>(null) }
        var menu by remember { mutableStateOf(false) }
        Dialog(onDismissRequest = { promoting = null }) {
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
                Column(
                    Modifier.fillMaxWidth().padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text("Promote to task", style = MaterialTheme.typography.titleLarge)
                    OutlinedTextField(
                        value = title,
                        onValueChange = { title = it },
                        label = { Text("Task title") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedButton(onClick = { menu = true }, modifier = Modifier.fillMaxWidth()) {
                        val name = categories.firstOrNull { it.id == categoryId }?.name ?: "No category"
                        Text("Category: $name")
                    }
                    androidx.compose.material3.DropdownMenu(
                        expanded = menu,
                        onDismissRequest = { menu = false },
                    ) {
                        androidx.compose.material3.DropdownMenuItem(
                            text = { Text("No category") },
                            onClick = { categoryId = null; menu = false },
                        )
                        categories.forEach { cat ->
                            androidx.compose.material3.DropdownMenuItem(
                                text = { Text(cat.name) },
                                onClick = { categoryId = cat.id; menu = false },
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        OutlinedButton(
                            modifier = Modifier.weight(1f).height(48.dp),
                            onClick = { promoting = null },
                        ) { Text("Cancel") }
                        Button(
                            modifier = Modifier.weight(1f).height(48.dp),
                            enabled = title.isNotBlank(),
                            onClick = {
                                val taskTitle = title.trim()
                                val cat = categoryId
                                promoting = null
                                scope.launch {
                                    try {
                                        repo.promoteClarification(item.id, taskTitle, cat)
                                        onMessage("Promoted to a task.")
                                    } catch (err: Exception) {
                                        onMessage(err.message ?: "Could not promote")
                                    }
                                }
                            },
                        ) { Text("Create task") }
                    }
                }
            }
        }
    }
}
