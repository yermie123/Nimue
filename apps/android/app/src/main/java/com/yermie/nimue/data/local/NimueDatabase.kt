package com.yermie.nimue.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [
        TaskEntity::class,
        CategoryEntity::class,
        EventEntity::class,
        ClarificationEntity::class,
        PendingMutationEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class NimueDatabase : RoomDatabase() {
    abstract fun taskDao(): TaskDao
    abstract fun categoryDao(): CategoryDao
    abstract fun eventDao(): EventDao
    abstract fun clarificationDao(): ClarificationDao
    abstract fun mutationDao(): PendingMutationDao

    companion object {
        @Volatile
        private var instance: NimueDatabase? = null

        fun getInstance(context: Context): NimueDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    NimueDatabase::class.java,
                    "nimue.db",
                ).fallbackToDestructiveMigration().build().also { instance = it }
            }
        }
    }
}
