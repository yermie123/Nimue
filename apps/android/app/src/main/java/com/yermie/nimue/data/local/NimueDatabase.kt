package com.yermie.nimue.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [
        TaskEntity::class,
        CategoryEntity::class,
        EventEntity::class,
        ClarificationEntity::class,
        PendingMutationEntity::class,
    ],
    version = 2,
    exportSchema = false,
)
abstract class NimueDatabase : RoomDatabase() {
    abstract fun taskDao(): TaskDao
    abstract fun categoryDao(): CategoryDao
    abstract fun eventDao(): EventDao
    abstract fun clarificationDao(): ClarificationDao
    abstract fun mutationDao(): PendingMutationDao

    companion object {
        private val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "ALTER TABLE tasks ADD COLUMN reminderMessagesJson TEXT NOT NULL DEFAULT '[]'",
                )
                db.execSQL(
                    "ALTER TABLE events ADD COLUMN reminderMessagesJson TEXT NOT NULL DEFAULT '[]'",
                )
            }
        }

        @Volatile
        private var instance: NimueDatabase? = null

        fun getInstance(context: Context): NimueDatabase {
            return instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    NimueDatabase::class.java,
                    "nimue.db",
                ).addMigrations(MIGRATION_1_2)
                    .fallbackToDestructiveMigration()
                    .build()
                    .also { instance = it }
            }
        }
    }
}
