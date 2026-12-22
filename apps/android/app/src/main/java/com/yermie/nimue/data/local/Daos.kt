package com.yermie.nimue.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface TaskDao {
    @Query(
        "SELECT * FROM tasks WHERE deletedAt IS NULL ORDER BY highlighted DESC, " +
            "CASE status WHEN 'todo' THEN 0 ELSE 1 END, " +
            "CASE WHEN dueAt IS NULL THEN 1 ELSE 0 END, dueAt ASC, updatedAt DESC",
    )
    fun observeAll(): Flow<List<TaskEntity>>

    @Query(
        "SELECT * FROM tasks WHERE deletedAt IS NULL AND status = 'todo' ORDER BY highlighted DESC, " +
            "CASE WHEN dueAt IS NULL THEN 1 ELSE 0 END, dueAt ASC, updatedAt DESC",
    )
    fun observeOpen(): Flow<List<TaskEntity>>

    @Query(
        "SELECT * FROM tasks WHERE deletedAt IS NULL AND status = 'todo' ORDER BY highlighted DESC, " +
            "CASE WHEN dueAt IS NULL THEN 1 ELSE 0 END, dueAt ASC LIMIT 20",
    )
    suspend fun widgetTasks(): List<TaskEntity>

    @Query(
        "SELECT * FROM tasks WHERE deletedAt IS NULL AND status = 'todo' AND " +
            "((dueAt IS NOT NULL AND dueAt < :endOfDay) OR (scheduledStart IS NOT NULL AND scheduledStart < :endOfDay)) " +
            "ORDER BY highlighted DESC, dueAt ASC, scheduledStart ASC LIMIT 12",
    )
    suspend fun widgetTodayTasks(endOfDay: String): List<TaskEntity>

    @Query("SELECT * FROM tasks WHERE deletedAt IS NULL")
    suspend fun getAll(): List<TaskEntity>

    @Query("SELECT * FROM tasks WHERE id = :id")
    suspend fun getById(id: String): TaskEntity?

    @Upsert
    suspend fun upsert(task: TaskEntity)

    @Upsert
    suspend fun upsertAll(list: List<TaskEntity>)

    @Query("DELETE FROM tasks WHERE id = :id")
    suspend fun deleteHard(id: String)

    @Query("DELETE FROM tasks")
    suspend fun clear()
}

@Dao
interface CategoryDao {
    @Query("SELECT * FROM categories WHERE deletedAt IS NULL ORDER BY sortOrder ASC, name ASC")
    fun observeAll(): Flow<List<CategoryEntity>>

    @Query("SELECT * FROM categories")
    suspend fun getAll(): List<CategoryEntity>

    @Upsert
    suspend fun upsertAll(list: List<CategoryEntity>)

    @Upsert
    suspend fun upsert(category: CategoryEntity)

    @Query("DELETE FROM categories WHERE id = :id")
    suspend fun deleteHard(id: String)
}

@Dao
interface EventDao {
    @Query("SELECT * FROM events WHERE deletedAt IS NULL ORDER BY startsAt ASC")
    fun observeAll(): Flow<List<EventEntity>>

    @Query("SELECT * FROM events WHERE deletedAt IS NULL")
    suspend fun getAll(): List<EventEntity>

    @Query(
        "SELECT * FROM events WHERE deletedAt IS NULL AND startsAt >= :startOfDay AND startsAt < :endOfDay " +
            "ORDER BY startsAt ASC LIMIT 10",
    )
    suspend fun widgetTodayEvents(startOfDay: String, endOfDay: String): List<EventEntity>

    @Upsert
    suspend fun upsertAll(list: List<EventEntity>)

    @Upsert
    suspend fun upsert(event: EventEntity)

    @Query("DELETE FROM events WHERE id = :id")
    suspend fun deleteHard(id: String)
}

@Dao
interface ClarificationDao {
    @Query("SELECT * FROM clarifications ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<ClarificationEntity>>

    @Query("SELECT * FROM clarifications")
    suspend fun getAll(): List<ClarificationEntity>

    @Query("SELECT * FROM clarifications WHERE status = 'pending' ORDER BY createdAt DESC LIMIT 8")
    suspend fun widgetPending(): List<ClarificationEntity>

    @Upsert
    suspend fun upsertAll(list: List<ClarificationEntity>)

    @Upsert
    suspend fun upsert(clarification: ClarificationEntity)

    @Query("DELETE FROM clarifications WHERE id = :id")
    suspend fun deleteHard(id: String)
}

@Dao
interface PendingMutationDao {
    @Query("SELECT * FROM pending_mutations ORDER BY id ASC")
    suspend fun getAll(): List<PendingMutationEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(mutation: PendingMutationEntity): Long

    @Query("DELETE FROM pending_mutations WHERE id = :id")
    suspend fun delete(id: Long)

    @Query("UPDATE pending_mutations SET attempts = attempts + 1, lastError = :error WHERE id = :id")
    suspend fun markFailed(id: Long, error: String)

    @Query("SELECT COUNT(*) FROM pending_mutations")
    fun observeCount(): Flow<Int>

    @Query("DELETE FROM pending_mutations")
    suspend fun clear()
}
